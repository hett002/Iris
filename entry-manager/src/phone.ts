import type { CountryMode } from './types'

const SUPPORTED_CALLING_CODES: Record<string, { country: string; min: number; max: number }> = {
  '1': { country: 'US/Canada', min: 10, max: 10 },
  '7': { country: 'Russia/Kazakhstan', min: 10, max: 10 },
  '20': { country: 'Egypt', min: 10, max: 10 },
  '27': { country: 'South Africa', min: 9, max: 9 },
  '33': { country: 'France', min: 9, max: 9 },
  '34': { country: 'Spain', min: 9, max: 9 },
  '39': { country: 'Italy', min: 9, max: 11 },
  '44': { country: 'United Kingdom', min: 10, max: 10 },
  '49': { country: 'Germany', min: 7, max: 12 },
  '61': { country: 'Australia', min: 9, max: 9 },
  '62': { country: 'Indonesia', min: 8, max: 12 },
  '63': { country: 'Philippines', min: 10, max: 10 },
  '64': { country: 'New Zealand', min: 8, max: 10 },
  '65': { country: 'Singapore', min: 8, max: 8 },
  '81': { country: 'Japan', min: 9, max: 10 },
  '86': { country: 'China', min: 11, max: 11 },
  '91': { country: 'India', min: 10, max: 10 },
  '92': { country: 'Pakistan', min: 10, max: 10 },
  '94': { country: 'Sri Lanka', min: 9, max: 9 },
  '880': { country: 'Bangladesh', min: 10, max: 10 },
  '966': { country: 'Saudi Arabia', min: 9, max: 9 },
  '971': { country: 'United Arab Emirates', min: 9, max: 9 },
}

const callingCodes = Object.keys(SUPPORTED_CALLING_CODES).sort((a, b) => b.length - a.length)

export function extractPhoneCandidates(text: string): string[] {
  const matches = text.match(/(?:\+|00)?\d(?:[\d\s().-]{5,}\d)/g) ?? []
  return [...new Set(matches.map((value) => value.trim()).filter((value) => {
    const digits = value.replace(/\D/g, '')
    return digits.length >= 7 && digits.length <= 16
  }))]
}

export function validatePhone(raw: string, mode: CountryMode) {
  const trimmed = raw.trim()
  const explicitInternational = trimmed.startsWith('+') || trimmed.startsWith('00')
  let digits = trimmed.replace(/\D/g, '')

  if (trimmed.startsWith('00')) digits = digits.slice(2)
  if (!digits) return { valid: false, phone: '', country: '', reason: 'No digits found.' }

  if (!explicitInternational) {
    if (mode === 'ask') {
      return { valid: false, phone: digits, country: '', reason: 'Choose India mode or enter a country code with +.' }
    }
    if (mode === 'india') {
      if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2)
      if (digits.length !== 10 || !/^[6-9]/.test(digits) || new Set(digits).size < 4) {
        return { valid: false, phone: digits, country: 'India', reason: 'Indian mobile numbers must be 10 digits, start with 6–9, and not be an obvious placeholder pattern.' }
      }
      return { valid: true, phone: `+91${digits}`, country: 'India', reason: '' }
    }
    return { valid: false, phone: digits, country: '', reason: 'Add + and the country calling code; local numbers are not guessed.' }
  }

  const callingCode = callingCodes.find((code) => digits.startsWith(code))
  if (!callingCode) {
    return { valid: false, phone: `+${digits}`, country: '', reason: 'Country calling code is not supported or could not be identified.' }
  }
  const nationalNumber = digits.slice(callingCode.length)
  const metadata = SUPPORTED_CALLING_CODES[callingCode]
  if (
    nationalNumber.length < metadata.min ||
    nationalNumber.length > metadata.max ||
    new Set(nationalNumber).size < 4 ||
    (callingCode === '91' && !/^[6-9]/.test(nationalNumber))
  ) {
    return {
      valid: false,
      phone: `+${digits}`,
      country: metadata.country,
      reason: `Number length or prefix does not match the supported ${metadata.country} range.`,
    }
  }
  return { valid: true, phone: `+${digits}`, country: metadata.country, reason: '' }
}
