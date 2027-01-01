export type CountryMode = 'ask' | 'india' | 'international'
export type DetectionStatus = 'valid' | 'invalid' | 'duplicate' | 'imported'
export type MemberStatus = 'not-invited' | 'invited' | 'joined' | 'pending' | 'declined'

export interface Batch {
  id: string
  name: string
  createdAt: string
  screenshotCount: number
  detectedCount: number
}

export interface Contact {
  id: string
  entryNumber: number
  phone: string
  displayName: string
  country: string
  batchId: string
  createdAt: string
  updatedAt: string
  manuallyEdited: boolean
}

export interface Detection {
  id: string
  batchId: string
  screenshotName: string
  raw: string
  phone: string
  country: string
  status: DetectionStatus
  reason: string
  confidence: number
  contactId?: string
}

export interface WhatsAppGroup {
  id: string
  name: string
  inviteLink: string
  createdAt: string
  updatedAt: string
}

export interface Membership {
  id: string
  contactId: string
  groupId: string
  status: MemberStatus
  invitationDate?: string
  joinedDate?: string
  updatedAt: string
}

export interface Activity {
  id: string
  message: string
  createdAt: string
}

export interface Workspace {
  nextEntryNumber: number
  countryMode: CountryMode
  batches: Batch[]
  contacts: Contact[]
  detections: Detection[]
  groups: WhatsAppGroup[]
  memberships: Membership[]
  activity: Activity[]
  processedScreenshots: number
}

export const EMPTY_WORKSPACE: Workspace = {
  nextEntryNumber: 1,
  countryMode: 'ask',
  batches: [],
  contacts: [],
  detections: [],
  groups: [],
  memberships: [],
  activity: [],
  processedScreenshots: 0,
}
