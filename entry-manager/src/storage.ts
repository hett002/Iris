import { EMPTY_WORKSPACE, type Workspace } from './types'

const DATABASE_NAME = 'entry-manager'
const STORE_NAME = 'workspace'
const WORKSPACE_KEY = 'main'

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Could not open local storage.'))
  })
}

export async function loadWorkspace(): Promise<Workspace> {
  const db = await openDatabase()
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(WORKSPACE_KEY)
      request.onsuccess = () => {
        const saved = request.result as Partial<Workspace> | undefined
        resolve(saved ? { ...EMPTY_WORKSPACE, ...saved } : EMPTY_WORKSPACE)
      }
      request.onerror = () => reject(request.error ?? new Error('Could not read local data.'))
    })
  } finally {
    db.close()
  }
}

export async function saveWorkspace(workspace: Workspace): Promise<void> {
  const db = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite')
      transaction.objectStore(STORE_NAME).put(workspace, WORKSPACE_KEY)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error ?? new Error('Could not save local data.'))
      transaction.onabort = () => reject(transaction.error ?? new Error('Saving local data was interrupted.'))
    })
  } finally {
    db.close()
  }
}

export async function clearWorkspace(): Promise<void> {
  const db = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite')
      transaction.objectStore(STORE_NAME).delete(WORKSPACE_KEY)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error ?? new Error('Could not clear local data.'))
      transaction.onabort = () => reject(transaction.error ?? new Error('Clearing local data was interrupted.'))
    })
  } finally {
    db.close()
  }
}
