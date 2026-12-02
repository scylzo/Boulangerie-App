import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import { Icon } from '@iconify/react';
import { validateBarcode } from '../../services/barcodeLookupService';

export type ScannerCameraError =
  | 'https_required'
  | 'permission_denied'
  | 'no_camera'
  | 'camera_in_use'
  | 'unknown';

export interface BarcodeScannerProps {
  /** Déclenché une seule fois par scan dès qu'un code-barres valide est détecté */
  onDetected: (barcode: string) => void;
  /** Ferme le scanner */
  onClose?: () => void;
  /** Titre affiché en haut du scanner */
  title?: string;
  /** Sous-titre / indication contextuelle */
  subtitle?: string;
  /** Si true, pause/arrête la caméra (ex: pendant un chargement externe) */
  paused?: boolean;
  /** Mode compact (dans une modale) ou plein écran mobile-first */
  fullScreen?: boolean;
}

const SUPPORTED_FORMATS = [
  BarcodeFormat.EAN_13,
  BarcodeFormat.EAN_8,
  BarcodeFormat.UPC_A,
  BarcodeFormat.UPC_E,
  BarcodeFormat.CODE_128,
];

/**
 * Arrête proprement tous les flux MediaStream attachés à une balise <video>
 * ainsi que le contrôleur ZXing.
 */
export function releaseScannerResources(
  controls: IScannerControls | null,
  videoEl: HTMLVideoElement | null
): void {
  try {
    controls?.stop();
  } catch {
    // noop
  }
  if (videoEl) {
    try {
      const stream = videoEl.srcObject as MediaStream | null;
      if (stream && typeof stream.getTracks === 'function') {
        stream.getTracks().forEach(track => {
          try {
            track.stop();
          } catch {
            // noop
          }
        });
      }
      videoEl.srcObject = null;
    } catch {
      // noop
    }
  }
}

export function classifyCameraError(err: unknown): ScannerCameraError {
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return 'https_required';
  }
  const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
  const msg = err && typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message).toLowerCase() : '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || msg.includes('permission')) {
    return 'permission_denied';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || msg.includes('not found') || msg.includes('no camera')) {
    return 'no_camera';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'camera_in_use';
  }
  return 'unknown';
}

const ERROR_MESSAGES: Record<ScannerCameraError, { title: string; detail: string }> = {
  https_required: {
    title: 'Connexion HTTPS requise pour la caméra',
    detail: 'Sur mobile, le navigateur bloque la caméra en HTTP. Ouvrez ChezMina en HTTPS ou utilisez la saisie manuelle ci-dessous.'
  },
  permission_denied: {
    title: 'Accès à la caméra refusé',
    detail: 'Autorisez l’accès caméra dans les paramètres de votre navigateur puis réessayez, ou saisissez le code-barres manuellement.'
  },
  no_camera: {
    title: 'Aucune caméra disponible',
    detail: 'Aucun capteur vidéo détecté sur cet appareil. Utilisez la saisie manuelle du code-barres ci-dessous.'
  },
  camera_in_use: {
    title: 'Caméra déjà utilisée',
    detail: 'Fermez les autres applications utilisant la caméra puis cliquez sur Réessayer.'
  },
  unknown: {
    title: 'Impossible de démarrer la caméra',
    detail: 'Vérifiez les autorisations caméra ou utilisez la saisie manuelle du code-barres.'
  }
};

export const BarcodeScanner: React.FC<BarcodeScannerProps> = ({
  onDetected,
  onClose,
  title = 'Scanner un code-barres',
  subtitle = 'Placez le code-barres dans le cadre',
  paused = false,
  fullScreen = false,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const hasDetectedRef = useRef(false);
  const mountedRef = useRef(true);

  const [cameraState, setCameraState] = useState<'initializing' | 'scanning' | 'detected' | 'error'>('initializing');
  const [cameraError, setCameraError] = useState<ScannerCameraError | null>(null);
  const [detectedCode, setDetectedCode] = useState<string | null>(null);
  const [showManualInput, setShowManualInput] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);
  const [scanSession, setScanSession] = useState(0);

  const stopCamera = useCallback(() => {
    releaseScannerResources(controlsRef.current, videoRef.current);
    controlsRef.current = null;
  }, []);

  const handleValidDetection = useCallback(
    (rawCode: string) => {
      // Verrou anti-détections multiples
      if (hasDetectedRef.current) return;
      const trimmed = rawCode.trim();
      if (!trimmed) return;

      hasDetectedRef.current = true;
      setDetectedCode(trimmed);
      setCameraState('detected');
      stopCamera();

      // Feedback haptique discret sur mobile si disponible
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(60);
        } catch {
          // noop
        }
      }

      onDetected(trimmed);
    },
    [onDetected, stopCamera]
  );

  const restartScan = useCallback(() => {
    hasDetectedRef.current = false;
    setDetectedCode(null);
    setCameraError(null);
    setManualError(null);
    setCameraState('initializing');
    setScanSession(prev => prev + 1);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopCamera();
    };
  }, [stopCamera]);

  useEffect(() => {
    if (paused) {
      stopCamera();
      return;
    }

    hasDetectedRef.current = false;
    setCameraError(null);
    setCameraState('initializing');

    // Vérifier le contexte sécurisé HTTPS (obligatoire sur Android / iOS hors localhost)
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      setCameraError('https_required');
      setCameraState('error');
      setShowManualInput(true);
      return;
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setCameraError('no_camera');
      setCameraState('error');
      setShowManualInput(true);
      return;
    }

    let cancelled = false;

    const startScanner = async () => {
      const videoEl = videoRef.current;
      if (!videoEl) return;

      try {
        const hints = new Map();
        hints.set(DecodeHintType.POSSIBLE_FORMATS, SUPPORTED_FORMATS);
        hints.set(DecodeHintType.TRY_HARDER, true);

        const reader = new BrowserMultiFormatReader(hints, {
          delayBetweenScanAttempts: 180,
          delayBetweenScanSuccess: 600,
        });

        const constraints: MediaStreamConstraints = {
          audio: false,
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        };

        const controls = await reader.decodeFromConstraints(
          constraints,
          videoEl,
          (result) => {
            if (cancelled || !mountedRef.current || hasDetectedRef.current) return;
            if (result) {
              const text = result.getText();
              if (text && text.trim().length > 0) {
                handleValidDetection(text);
              }
            }
          }
        );

        if (cancelled || !mountedRef.current) {
          releaseScannerResources(controls, videoEl);
          return;
        }

        controlsRef.current = controls;
        setCameraState('scanning');
      } catch (err) {
        if (cancelled || !mountedRef.current) return;
        stopCamera();
        const errType = classifyCameraError(err);
        setCameraError(errType);
        setCameraState('error');
        setShowManualInput(true);
      }
    };

    startScanner();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [paused, scanSession, handleValidDetection, stopCamera]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateBarcode(manualCode);
    if (!check.valid) {
      setManualError(check.reason || 'Code-barres invalide');
      return;
    }
    setManualError(null);
    handleValidDetection(check.normalized);
  };

  const errInfo = cameraError ? ERROR_MESSAGES[cameraError] : null;

  return (
    <div
      className={
        fullScreen
          ? 'fixed inset-0 z-50 bg-sand-950/95 flex flex-col justify-between p-4 sm:p-6'
          : 'bg-sand-950 rounded-2xl overflow-hidden border border-sand-800 text-white'
      }
    >
      {/* En-tête scanner */}
      <div className="flex items-center justify-between gap-3 px-4 py-3 bg-sand-900/90 border-b border-sand-800">
        <div className="min-w-0">
          <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2 truncate">
            <Icon icon="mdi:barcode-scan" className="w-5 h-5 text-teal-400 shrink-0" />
            <span className="truncate">{title}</span>
          </h3>
          <p className="text-[11px] text-sand-300 truncate">{subtitle}</p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="p-2 rounded-xl bg-sand-800 hover:bg-sand-700 text-sand-200 transition-colors shrink-0"
            aria-label="Fermer le scanner"
          >
            <Icon icon="mdi:close" className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Zone Caméra */}
      <div className="relative w-full aspect-[4/3] sm:aspect-[16/10] max-h-[360px] bg-black overflow-hidden flex items-center justify-center">
        <video
          ref={videoRef}
          className={`w-full h-full object-cover ${cameraState === 'error' ? 'hidden' : 'block'}`}
          playsInline
          muted
          autoPlay
        />

        {/* Cadre de lecture superposé */}
        {cameraState !== 'error' && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div
              className={`relative w-[78%] max-w-[300px] h-[48%] max-h-[150px] rounded-xl transition-all duration-300 ${
                cameraState === 'detected'
                  ? 'border-2 border-emerald-400 bg-emerald-500/15 scale-[1.03]'
                  : 'border-2 border-white/75 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]'
              }`}
            >
              {/* Coins visuels */}
              <span className="absolute -top-0.5 -left-0.5 w-6 h-6 border-t-4 border-l-4 border-teal-400 rounded-tl-lg" />
              <span className="absolute -top-0.5 -right-0.5 w-6 h-6 border-t-4 border-r-4 border-teal-400 rounded-tr-lg" />
              <span className="absolute -bottom-0.5 -left-0.5 w-6 h-6 border-b-4 border-l-4 border-teal-400 rounded-bl-lg" />
              <span className="absolute -bottom-0.5 -right-0.5 w-6 h-6 border-b-4 border-r-4 border-teal-400 rounded-br-lg" />

              {/* Ligne laser discrète */}
              {cameraState === 'scanning' && (
                <div className="absolute inset-x-3 top-1/2 -translate-y-1/2 h-0.5 bg-teal-400/90 shadow-[0_0_8px_rgba(45,212,191,0.9)] animate-pulse" />
              )}

              {/* Badge de confirmation lors de la détection */}
              {cameraState === 'detected' && detectedCode && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-emerald-950/60 rounded-xl animate-in fade-in duration-200">
                  <Icon icon="mdi:check-circle" className="w-8 h-8 text-emerald-400" />
                  <span className="text-xs font-mono font-bold text-white tracking-wider">
                    {detectedCode}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* État initialisation caméra */}
        {cameraState === 'initializing' && (
          <div className="absolute inset-0 bg-sand-950/80 flex flex-col items-center justify-center gap-2 text-sand-200">
            <Icon icon="mdi:loading" className="w-7 h-7 animate-spin text-teal-400" />
            <span className="text-xs font-medium">Ouverture de la caméra…</span>
          </div>
        )}

        {/* État erreur caméra */}
        {cameraState === 'error' && errInfo && (
          <div className="p-5 text-center max-w-sm space-y-3">
            <div className="w-12 h-12 mx-auto rounded-full bg-amber-500/20 text-amber-300 flex items-center justify-center">
              <Icon icon="mdi:camera-off-outline" className="w-6 h-6" />
            </div>
            <p className="text-sm font-bold text-white">{errInfo.title}</p>
            <p className="text-xs text-sand-300 leading-relaxed">{errInfo.detail}</p>
            <button
              type="button"
              onClick={restartScan}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold transition-colors"
            >
              <Icon icon="mdi:refresh" className="w-4 h-4" />
              Réessayer la caméra
            </button>
          </div>
        )}
      </div>

      {/* Pied de page : actions rapides + saisie manuelle */}
      <div className="p-3.5 sm:p-4 bg-sand-900 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] text-sand-400">
            <Icon icon="mdi:barcode" className="w-4 h-4 text-sand-400" />
            <span>EAN-13 · EAN-8 · UPC · Code 128</span>
          </div>

          <div className="flex items-center gap-2">
            {cameraState === 'detected' && (
              <button
                type="button"
                onClick={restartScan}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold transition-colors"
              >
                <Icon icon="mdi:reload" className="w-3.5 h-3.5" />
                Rescanner
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowManualInput(v => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sand-800 hover:bg-sand-700 text-sand-100 text-xs font-semibold transition-colors"
            >
              <Icon icon="mdi:keyboard-outline" className="w-3.5 h-3.5" />
              {showManualInput ? 'Masquer saisie' : 'Saisie manuelle'}
            </button>
          </div>
        </div>

        {showManualInput && (
          <form onSubmit={handleManualSubmit} className="space-y-2 pt-1 border-t border-sand-800">
            <div className="flex items-center gap-2">
              <input
                type="text"
                inputMode="numeric"
                value={manualCode}
                onChange={e => {
                  setManualCode(e.target.value);
                  if (manualError) setManualError(null);
                }}
                placeholder="Ex : 3017620422003 ou 00123456"
                className="flex-1 px-3 py-2 text-sm font-mono bg-sand-950 border border-sand-700 rounded-xl text-white placeholder:text-sand-500 outline-none focus:border-teal-400"
                autoComplete="off"
              />
              <button
                type="submit"
                className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs sm:text-sm font-semibold transition-colors shrink-0"
              >
                Valider
              </button>
            </div>
            {manualError && (
              <p className="text-xs text-amber-300 flex items-center gap-1">
                <Icon icon="mdi:alert-circle-outline" className="w-4 h-4 shrink-0" />
                {manualError}
              </p>
            )}
          </form>
        )}
      </div>
    </div>
  );
};
