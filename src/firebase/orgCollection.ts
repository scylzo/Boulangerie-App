import {
  collection,
  doc,
  type CollectionReference,
  type DocumentReference
} from 'firebase/firestore';
import { db } from './config';
import { useOrganizationStore } from '../store/organizationStore';
import { DEFAULT_ORGANIZATION_ID } from '../types/organization';

/** Collections toujours globales à la racine (jamais sous organizations/{orgId}) */
const ROOT_ONLY_COLLECTIONS = new Set(['users', 'organizations']);

export function getCurrentOrgId(): string {
  return useOrganizationStore.getState().organization?.id || DEFAULT_ORGANIZATION_ID;
}

/**
 * Retourne la référence Firestore scopée à l'organisation connectée :
 * - Pour Chez Mina (`chez-mina`) : collection racine (zéro migration, 100% rétrocompatible)
 * - Pour tout autre client SaaS (`orgId`) : `organizations/{orgId}/{collectionName}`
 *   (isolation physique stricte + zéro index composite supplémentaire requis).
 */
export function orgCollection(collectionName: string): CollectionReference {
  if (ROOT_ONLY_COLLECTIONS.has(collectionName)) {
    return collection(db, collectionName);
  }
  const orgId = getCurrentOrgId();
  if (orgId === DEFAULT_ORGANIZATION_ID) {
    return collection(db, collectionName);
  }
  return collection(db, 'organizations', orgId, collectionName);
}

/**
 * Retourne la référence d'un document scopé à l'organisation connectée.
 */
export function orgDoc(collectionName: string, docId: string): DocumentReference {
  if (ROOT_ONLY_COLLECTIONS.has(collectionName)) {
    return doc(db, collectionName, docId);
  }
  const orgId = getCurrentOrgId();
  if (orgId === DEFAULT_ORGANIZATION_ID) {
    return doc(db, collectionName, docId);
  }
  return doc(db, 'organizations', orgId, collectionName, docId);
}
