import {
  collection,
  doc,
  addDoc,
  updateDoc,
  deleteDoc,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  Timestamp
} from 'firebase/firestore';
import { db } from './config';
import { orgCollection } from './orgCollection';

// Collections de base
export const collectionsRef = {
  clients: collection(db, 'clients'),
  produits: collection(db, 'produits'),
  livreurs: collection(db, 'livreurs'),
  users: collection(db, 'users'),
  productionPrograms: collection(db, 'productionPrograms'),
  clientOrders: collection(db, 'clientOrders'),
  shopStock: collection(db, 'shopStock'),
  shopShifts: collection(db, 'shopShifts'),
  shopSales: collection(db, 'shopSales'),
  clientReturns: collection(db, 'clientReturns'),
  dailyReports: collection(db, 'dailyReports'),
  factures: collection(db, 'factures'),
  parametres: collection(db, 'parametres'),
  // Stock
  matieres: collection(db, 'matieres'),
  mouvements: collection(db, 'mouvements'),
  fournisseurs: collection(db, 'fournisseurs'),
  depenses: collection(db, 'depenses'),
};

// Utilitaires pour la conversion Date <-> Timestamp
export const dateToTimestamp = (date: any): Timestamp => {
  if (!date) return Timestamp.now();
  if (date instanceof Timestamp) return date;
  if (typeof date.toMillis === 'function') return date;
  if (typeof date.toDate === 'function') return Timestamp.fromDate(date.toDate());
  if (typeof date === 'object' && typeof date.seconds === 'number') {
    return new Timestamp(date.seconds, date.nanoseconds || 0);
  }
  if (date instanceof Date) return isNaN(date.getTime()) ? Timestamp.now() : Timestamp.fromDate(date);
  const parsed = new Date(date);
  return isNaN(parsed.getTime()) ? Timestamp.now() : Timestamp.fromDate(parsed);
};

export const timestampToDate = (timestamp: any): Date => {
  if (!timestamp) return new Date();
  if (timestamp instanceof Date) return timestamp;
  if (typeof timestamp.toDate === 'function') return timestamp.toDate();
  if (typeof timestamp.toMillis === 'function') return new Date(timestamp.toMillis());
  if (timestamp && typeof timestamp.seconds === 'number') return new Date(timestamp.seconds * 1000);
  const parsed = new Date(timestamp);
  return isNaN(parsed.getTime()) ? new Date() : parsed;
};

// Nettoyage récursif des champs undefined (interdits par Firestore)
const cleanUndefined = (data: any): any => {
  if (data === null || data === undefined) return data;
  if (data instanceof Date) return data;
  if (data instanceof Timestamp) return data;
  if (typeof data === 'object' && typeof data.toMillis === 'function') return data;
  if (typeof data === 'object' && typeof data.isEqual === 'function' && 'seconds' in data) return data;
  // Si c'est un Timestamp sérialisé sans prototype, le restaurer en vrai Timestamp Firestore
  if (typeof data === 'object' && typeof data.seconds === 'number' && typeof data.nanoseconds === 'number') {
    return new Timestamp(data.seconds, data.nanoseconds);
  }
  if (Array.isArray(data)) return data.map(cleanUndefined);
  if (typeof data === 'object') {
    const cleaned: Record<string, any> = {};
    for (const [key, value] of Object.entries(data)) {
      if (value !== undefined) {
        cleaned[key] = cleanUndefined(value);
      }
    }
    return cleaned;
  }
  return data;
};

// Fonctions CRUD génériques (scopées automatiquement à l'organisation active)
export const firestoreService = {
  // CREATE
  async create<T extends Record<string, any>>(collectionName: keyof typeof collectionsRef, data: T) {
    const colRef = orgCollection(collectionName);
    const cleaned = cleanUndefined(data);
    return await addDoc(colRef, cleaned);
  },

  // READ
  async getById<T>(collectionName: keyof typeof collectionsRef, id: string): Promise<T | null> {
    const docRef = doc(orgCollection(collectionName), id);
    const docSnap = await getDoc(docRef);

    if (docSnap.exists()) {
      return { id: docSnap.id, ...docSnap.data() } as T;
    }
    return null;
  },

  async getAll<T>(collectionName: keyof typeof collectionsRef): Promise<T[]> {
    const q = query(orgCollection(collectionName), limit(100));
    const querySnapshot = await getDocs(q);
    return querySnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    } as T));
  },

  async getByQuery<T>(
    collectionName: keyof typeof collectionsRef,
    constraints: any[]
  ): Promise<T[]> {
    const q = query(orgCollection(collectionName), ...constraints);
    const querySnapshot = await getDocs(q);
    return querySnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    } as T));
  },

  // UPDATE
  async update(collectionName: keyof typeof collectionsRef, id: string, data: Partial<any>) {
    const docRef = doc(orgCollection(collectionName), id);
    const cleaned = cleanUndefined(data);
    return await updateDoc(docRef, cleaned);
  },

  // DELETE
  async delete(collectionName: keyof typeof collectionsRef, id: string) {
    const docRef = doc(orgCollection(collectionName), id);
    return await deleteDoc(docRef);
  }
};

// Fonctions spécifiques métier
export const businessQueries = {
  // Programmes de production
  async getProgrammeByDate(date: Date) {
    const dStr = (date instanceof Date && !isNaN(date.getTime()))
      ? (date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0
          ? date.toISOString().slice(0, 10)
          : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`)
      : (typeof date === 'string' ? (date as string).slice(0, 10) : new Date().toISOString().slice(0, 10));

    const [y, m, d] = dStr.split('-').map(Number);
    const dateStart = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0));
    const dateEnd = new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999));

    return await firestoreService.getByQuery('productionPrograms', [
      where('dateProduction', '>=', dateToTimestamp(dateStart)),
      where('dateProduction', '<=', dateToTimestamp(dateEnd))
    ]);
  },

  // Livraisons du jour
  async getLivraisonsByDate(date: Date) {
    const dateStart = new Date(date);
    dateStart.setHours(0, 0, 0, 0);
    const dateEnd = new Date(date);
    dateEnd.setHours(23, 59, 59, 999);

    return await firestoreService.getByQuery('clientReturns', [
      where('dateLivraison', '>=', dateToTimestamp(dateStart)),
      where('dateLivraison', '<=', dateToTimestamp(dateEnd))
    ]);
  },

  // Stock boutique du jour
  async getStockBoutiqueByDate(date: Date) {
    const dateStart = new Date(date);
    dateStart.setHours(0, 0, 0, 0);
    const dateEnd = new Date(date);
    dateEnd.setHours(23, 59, 59, 999);

    return await firestoreService.getByQuery('shopStock', [
      where('date', '>=', dateToTimestamp(dateStart)),
      where('date', '<=', dateToTimestamp(dateEnd))
    ]);
  },

  // Rapport du jour
  async getRapportByDate(date: Date) {
    const dateStart = new Date(date);
    dateStart.setHours(0, 0, 0, 0);
    const dateEnd = new Date(date);
    dateEnd.setHours(23, 59, 59, 999);

    return await firestoreService.getByQuery('dailyReports', [
      where('date', '>=', dateToTimestamp(dateStart)),
      where('date', '<=', dateToTimestamp(dateEnd))
    ]);
  },

  // Clients actifs
  async getClientsActifs() {
    return await firestoreService.getByQuery('clients', [
      where('active', '==', true),
      orderBy('nom')
    ]);
  },

  // Produits actifs
  async getProduitsActifs() {
    return await firestoreService.getByQuery('produits', [
      where('active', '==', true),
      orderBy('nom')
    ]);
  }
};

// Fonctions de listener en temps réel
export const realTimeListeners = {
  // Listener pour les programmes de production par date
  subscribeToProgram(date: Date, callback: (programs: any[]) => void, onError?: (error: any) => void) {
    const dStr = (date instanceof Date && !isNaN(date.getTime()))
      ? (date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0
          ? date.toISOString().slice(0, 10)
          : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`)
      : (typeof date === 'string' ? (date as string).slice(0, 10) : new Date().toISOString().slice(0, 10));

    const [y, m, d] = dStr.split('-').map(Number);
    const dateStart = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0));
    const dateEnd = new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999));

    const q = query(
      orgCollection('productionPrograms'),
      where('dateProduction', '>=', dateToTimestamp(dateStart)),
      where('dateProduction', '<=', dateToTimestamp(dateEnd))
    );

    return onSnapshot(q, (querySnapshot) => {
      const programs = querySnapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));
      callback(programs);
    }, (error) => {
      console.error('❌ Erreur listener programme:', error);
      if (onError) onError(error);
    });
  },

  // Listener pour les factures
  subscribeToFactures(callback: (factures: any[]) => void, dateDebut?: Date, dateFin?: Date) {
    let q;

    if (dateDebut && dateFin) {
      q = query(
        orgCollection('factures'),
        where('dateLivraison', '>=', dateToTimestamp(dateDebut)),
        where('dateLivraison', '<=', dateToTimestamp(dateFin)),
        orderBy('dateLivraison', 'desc')
      );
    } else {
      q = query(
        orgCollection('factures'),
        orderBy('dateFacture', 'desc'),
        limit(50)
      );
    }

    return onSnapshot(q, (querySnapshot) => {
      const factures = querySnapshot.docs.map(doc => {
        const data = doc.data();
        return {
          id: doc.id,
          ...data,
          dateLivraison: timestampToDate(data.dateLivraison as Timestamp),
          dateFacture: timestampToDate(data.dateFacture as Timestamp),
          createdAt: timestampToDate(data.createdAt as Timestamp),
          updatedAt: timestampToDate(data.updatedAt as Timestamp),
          validatedAt: data.validatedAt ? timestampToDate(data.validatedAt as Timestamp) : undefined,
          paidAt: data.paidAt ? timestampToDate(data.paidAt as Timestamp) : undefined,
          reglements: data.reglements ? data.reglements.map((r: any) => ({
            ...r,
            date: r.date ? timestampToDate(r.date as Timestamp) : undefined
          })) : undefined,
        };
      });
      callback(factures);
    }, (error) => {
      console.error('❌ Erreur listener factures:', error);
    });
  },

  // Listener générique pour une collection
  subscribeToCollection<T>(
    collectionName: keyof typeof collectionsRef,
    callback: (data: T[]) => void,
    constraints: any[] = []
  ) {
    const colRef = orgCollection(collectionName);
    const q = constraints.length > 0
      ? query(colRef, ...constraints)
      : colRef;

    return onSnapshot(q, (querySnapshot) => {
      const data = querySnapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      } as T));
      callback(data);
    }, (error) => {
      console.error(`❌ Erreur listener ${collectionName}:`, error);
    });
  }
};