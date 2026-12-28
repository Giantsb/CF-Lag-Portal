
import { SCRIPT_URL, WOD_SCRIPT_URL, HMO_SCRIPT_URL } from '../constants';
import { MemberData, LoginResponse } from '../types';
import { hashPin } from '../utils/encryption';

const toSafeString = (value: any): string => (value === null || value === undefined ? '' : String(value));

export function normalizeMemberData(raw: any): MemberData {
  return {
    firstName: toSafeString(raw?.firstName),
    lastName: toSafeString(raw?.lastName),
    email: toSafeString(raw?.email),
    phone: toSafeString(raw?.phone),
    package: toSafeString(raw?.package),
    amount: toSafeString(raw?.amount),
    duration: toSafeString(raw?.duration),
    startDate: toSafeString(raw?.startDate),
    expirationDate: toSafeString(raw?.expirationDate),
    status: toSafeString(raw?.status),
    pauseDays: toSafeString(raw?.pauseDays)
  };
}

/**
 * Normalizes a phone number by returning an ordered list of lookup candidates
 * (trimmed input, digits-only, and variants with/without a leading '0' or '234' prefix).
 */
export function getPhoneCandidates(phone: string): string[] {
  const trimmed = toSafeString(phone).trim();
  const digits = trimmed.replace(/\D/g, '');
  const candidates: string[] = [];

  const add = (value: string) => {
    if (value && !candidates.includes(value)) {
      candidates.push(value);
    }
  };

  add(trimmed);
  if (digits && digits !== trimmed) add(digits);

  if (digits.startsWith('0') && digits.length === 11) {
    add(digits.slice(1));
  } else if (!digits.startsWith('0') && digits.length === 10) {
    add(`0${digits}`);
  } else if (digits.startsWith('234') && digits.length === 13) {
    const local10 = digits.slice(3);
    add(local10);
    add(`0${local10}`);
  } else if (digits.startsWith('0') && digits.length > 1) {
    add(digits.replace(/^0+/, ''));
  }

  return candidates;
}

const PHONE_NOT_FOUND_REGEX =
  /not\s+found|no\s+(member|user|account|record)|does\s+not\s+exist|doesn't\s+exist|unknown\s+(phone|user|member)|unregistered/i;

const LOGIN_FOUND_ERROR_REGEX =
  /invalid\s+pin|wrong\s+pin|incorrect\s+pin|pin\s+mismatch|suspended|expired/i;

const INVALID_PIN_MESSAGE_REGEX =
  /invalid\s+pin|wrong\s+pin|incorrect\s+pin|pin\s+mismatch|verification\s+failed/i;

/**
 * Generates deduplicated PIN hashes salted with every normalized phone candidate
 * so logins/verifications succeed even if a member switched leading-'0' format.
 */
export function getHashedPinCandidates(pin: string, phone: string): string[] {
  const hashes: string[] = [];
  for (const candidate of getPhoneCandidates(phone)) {
    const hash = hashPin(pin, candidate);
    if (!hashes.includes(hash)) {
      hashes.push(hash);
    }
  }
  return hashes;
}

function isPhoneNotFoundMessage(message?: string): boolean {
  return Boolean(message && PHONE_NOT_FOUND_REGEX.test(message));
}

function isInvalidPinResponse(result: any): boolean {
  return Boolean(
    result &&
      (result.invalidPin ||
        (result.message && INVALID_PIN_MESSAGE_REGEX.test(result.message)))
  );
}

function shouldRetryLogin(result: any): boolean {
  if (!result || result.success || result.invalidPin || result.needsPin) {
    return false;
  }
  if (result.message && LOGIN_FOUND_ERROR_REGEX.test(result.message)) {
    return false;
  }
  return true;
}

/**
 * Common fetch wrapper for Apps Script POST requests.
 */
async function callAppsScript(payload: any, portalType: 'member' | 'hmo' = 'member') {
  // Select target URL based on portal type
  const targetUrl = portalType === 'hmo' ? HMO_SCRIPT_URL : SCRIPT_URL;

  // Demo Mode Bypass
  if (payload.phone === '08000000000') {
    if (payload.action === 'login') {
      // Mock successful login for demo
      return {
        success: true,
        member: {
          firstName: 'Demo',
          lastName: 'Member',
          email: 'demo@cflagos.com',
          phone: '08000000000',
          package: portalType === 'hmo' ? 'HMO Plan' : 'Unlimited Monthly',
          amount: '50,000',
          duration: '12 Months',
          startDate: '2026-02-01',
          expirationDate: '2027-02-01',
          status: 'Valid',
          pauseDays: '0'
        }
      };
    }
    if (payload.action === 'verifyPhone') {
      return { success: true, exists: true, message: 'Phone number verified' };
    }
    if (payload.action === 'requestResetOTP') {
      return { success: true, message: 'Recovery code sent to your email address.' };
    }
    if (payload.action === 'resetPinWithOTP') {
      return { success: true, message: 'Your PIN has been successfully reset. You can now log in.' };
    }
    if (payload.action === 'updateEmail') {
      return { success: true, message: 'Email address updated successfully', updatedEmail: payload.newEmail };
    }
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 35000);

  try {
    console.log(`[MembershipService] Action: ${payload.action} | Phone: ${payload.phone} | Portal: ${portalType}`);
    
    if (!targetUrl) {
      throw new Error(`${portalType === 'hmo' ? 'HMO' : 'Member'} portal script URL is not configured.`);
    }

    const response = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(payload),
      redirect: 'follow',
      signal: controller.signal
    });

    clearTimeout(timeoutId);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const text = await response.text();
    try {
      return JSON.parse(text);
    } catch (e) {
      if (text.trim().toLowerCase().startsWith('<!doctype html')) {
        throw new Error('Backend script error (HTML returned). Check GAS permissions.');
      }
      throw new Error('Invalid JSON response from server.');
    }
  } catch (err: any) {
    clearTimeout(timeoutId);
    console.error('[MembershipService] Request failed:', err.message);
    throw err;
  }
}

async function callWithPhoneFallback(
  payload: any,
  portalType: 'member' | 'hmo',
  shouldRetry: (result: any) => boolean
): Promise<{ result: any; matchedPhone: string }> {
  const candidates = getPhoneCandidates(payload.phone || '');
  let lastResult: any = null;
  let lastPhone = candidates[0] || (payload.phone || '').trim();

  for (const candidate of candidates) {
    const result = await callAppsScript({ ...payload, phone: candidate }, portalType);
    lastResult = result;
    lastPhone = candidate;
    if (!shouldRetry(result)) {
      return { result, matchedPhone: candidate };
    }
  }

  return { result: lastResult, matchedPhone: lastPhone };
}

/**
 * Verifies if a phone number exists.
 * Uses the dedicated 'verifyPhone' action, with fallback to 'getMember'.
 */
export async function verifyPhoneExists(phone: string, portalType: 'member' | 'hmo' = 'member'): Promise<{ success: boolean; error?: string }> {
  try {
    console.log(`[MembershipService] Verifying phone using "verifyPhone" on ${portalType} portal...`);
    const { result } = await callWithPhoneFallback(
      { action: 'verifyPhone', phone },
      portalType,
      (res) => !(res && res.success && res.exists)
    );
    
    if (result?.success && result?.exists) {
      return { success: true };
    } else {
      return { 
        success: false, 
        error: result?.message || 'This phone number was not found in our membership records.' 
      };
    }
  } catch (err: any) {
    try {
      console.log(`[MembershipService] Fallback to "getMember" for verification...`);
      const { result: fallbackResult } = await callWithPhoneFallback(
        { action: 'getMember', phone },
        portalType,
        (res) => res?.success !== true
      );
      if (fallbackResult?.success === true) {
        return { success: true };
      }
    } catch (_) {}
    return { success: false, error: 'Service temporarily unavailable. Please try again later.' };
  }
}

export async function loginMember(
  phone: string,
  hashedPin: string,
  portalType: 'member' | 'hmo' = 'member',
  alternateHashedPins: string[] = []
): Promise<LoginResponse> {
  try {
    let { result, matchedPhone } = await callWithPhoneFallback(
      {
        action: 'login',
        phone,
        hashedPin: hashedPin
      },
      portalType,
      shouldRetryLogin
    );

    if (isInvalidPinResponse(result) && alternateHashedPins.length > 0) {
      for (const altHash of alternateHashedPins) {
        if (!altHash || altHash === hashedPin) continue;
        const retryResult = await callAppsScript(
          {
            action: 'login',
            phone: matchedPhone,
            hashedPin: altHash
          },
          portalType
        );
        result = retryResult;
        if (!isInvalidPinResponse(retryResult)) {
          break;
        }
      }
    }

    if (result?.success) {
      if (result.invalidPin) return { success: false, error: 'Invalid PIN. Please try again.', invalidPin: true };
      if (result.needsPin) return { success: true, needsSetup: true };
      return { success: true, member: result.member ? normalizeMemberData(result.member) : result.member };
    }

    return {
      success: false,
      error: result?.message || 'Login failed.',
      needsSetup: result?.needsPin,
      invalidPin: result?.invalidPin
    };
  } catch (err: any) {
    return { success: false, error: err.message || 'Login failed.' };
  }
}

export async function createPin(phone: string, hashedPin: string, portalType: 'member' | 'hmo' = 'member'): Promise<{ success: boolean; message?: string; data?: any }> {
  try {
    const { result } = await callWithPhoneFallback(
      {
        action: 'setupPin',
        phone,
        hashedPin: hashedPin
      },
      portalType,
      (res) => !res?.success && isPhoneNotFoundMessage(res?.message)
    );
    return { success: result?.success, message: result?.message, data: result?.data };
  } catch (err: any) {
    return { success: false, message: err.message || 'Failed to update PIN.' };
  }
}

export async function getMemberByPhone(phone: string, portalType: 'member' | 'hmo' = 'member'): Promise<MemberData | null> {
  try {
    const { result } = await callWithPhoneFallback(
      { action: 'getMember', phone },
      portalType,
      (res) => !(res?.success && res?.member)
    );
    return (result?.success && result?.member) ? normalizeMemberData(result.member) : null;
  } catch (err: any) {
    return null;
  }
}

export async function saveNotificationToken(phone: string, token: string, portalType: 'member' | 'hmo' = 'member'): Promise<{ success: boolean; message?: string }> {
  try {
    const { result } = await callWithPhoneFallback(
      {
        action: 'saveNotificationToken',
        phone,
        token: token
      },
      portalType,
      (res) => !res?.success && isPhoneNotFoundMessage(res?.message)
    );
    return { success: result?.success, message: result?.message };
  } catch (err: any) {
    return { success: false, message: 'Failed to save token.' };
  }
}

/**
 * Fetches the status of the most recent pause request for a member.
 * Uses GET request as per the Google Apps Script doGet implementation.
 */
export async function getPauseStatus(
  phone: string,
  portalType: 'member' | 'hmo' = 'member'
): Promise<{ status: string; date?: string; denialNote?: string }> {
  // Demo Mode Bypass
  if (phone === '08000000000') {
    return { status: 'Pending', date: '2026-03-02' };
  }

  try {
    // Select base script URL based on portal type
    const baseScriptUrl = portalType === 'hmo' ? HMO_SCRIPT_URL : SCRIPT_URL;
    
    // Use WOD_SCRIPT_URL if available for members, as it often contains the unified logic
    // For HMO, we strictly use HMO_SCRIPT_URL
    const targetUrl = portalType === 'hmo' ? HMO_SCRIPT_URL : (WOD_SCRIPT_URL || baseScriptUrl);
    
    if (!targetUrl) return { status: 'None' };

    const candidates = getPhoneCandidates(phone);
    let lastResponse: { status: string; date?: string; denialNote?: string } = { status: 'None' };

    for (const candidate of candidates) {
      // Sending both userId and phone for maximum compatibility with different script versions
      const encodedPhone = encodeURIComponent(candidate);
      const url = `${targetUrl}?mode=pauseStatus&userId=${encodedPhone}&phone=${encodedPhone}`;
      
      console.log(`[MembershipService] Checking pause status for: ${candidate}`);
      
      const response = await fetch(url, {
        method: 'GET',
        redirect: 'follow'
      });

      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      
      const result = await response.json();
      const rawDenialNote =
        result['Denial Note'] ??
        result.denialNote ??
        result.denial_note ??
        result.note ??
        result.reason ??
        '';
      const denialNote =
        typeof rawDenialNote === 'string'
          ? rawDenialNote.trim()
          : String(rawDenialNote || '').trim();

      lastResponse = {
        status: result.status || 'None',
        date: result.date || '',
        denialNote
      };

      if (lastResponse.status !== 'None') {
        return lastResponse;
      }
    }

    return lastResponse;
  } catch (err: any) {
    console.error('[MembershipService] Failed to fetch pause status:', err.message);
    return { status: 'Error' };
  }
}

/**
 * Requests a 6-digit OTP code to reset a member's PIN.
 * Requires their registered email to match the phone record.
 */
export async function requestResetOTP(
  phone: string,
  email: string,
  portalType: 'member' | 'hmo' = 'member'
): Promise<{ success: boolean; message?: string }> {
  try {
    const action = portalType === 'hmo' ? 'sendResetOTP' : 'requestResetOTP';
    const { result } = await callWithPhoneFallback(
      {
        action: action,
        phone,
        email: email.trim()
      },
      portalType,
      (res) => !res?.success && isPhoneNotFoundMessage(res?.message)
    );
    return { success: result?.success, message: result?.message };
  } catch (err: any) {
    return { success: false, message: err.message || 'Failed to send recovery code.' };
  }
}

/**
 * Resets the 4-digit PIN using the 6-digit OTP code received in email.
 */
export async function resetPinWithOTP(
  phone: string,
  otp: string,
  newHashedPin: string,
  portalType: 'member' | 'hmo' = 'member'
): Promise<{ success: boolean; message?: string }> {
  try {
    const { result } = await callWithPhoneFallback(
      {
        action: 'resetPinWithOTP',
        phone,
        otp: otp.trim(),
        newHashedPin: newHashedPin,
        hashedPin: newHashedPin // Map to hashedPin for Workbook B (HMO) script
      },
      portalType,
      (res) => !res?.success && isPhoneNotFoundMessage(res?.message)
    );
    return { success: result?.success, message: result?.message };
  } catch (err: any) {
    return { success: false, message: err.message || 'Failed to reset PIN.' };
  }
}

/**
 * Updates a member's email address in the sheet (authenticated by phone + hashed PIN).
 */
export async function updateEmail(
  phone: string,
  hashedPin: string,
  newEmail: string,
  portalType: 'member' | 'hmo' = 'member',
  alternateHashedPins: string[] = []
): Promise<{ success: boolean; message?: string; updatedEmail?: string }> {
  try {
    let { result, matchedPhone } = await callWithPhoneFallback(
      {
        action: 'updateEmail',
        phone,
        hashedPin: hashedPin,
        newEmail: newEmail.trim()
      },
      portalType,
      (res) => !res?.success && isPhoneNotFoundMessage(res?.message)
    );

    if (!result?.success && isInvalidPinResponse(result) && alternateHashedPins.length > 0) {
      for (const altHash of alternateHashedPins) {
        if (!altHash || altHash === hashedPin) continue;
        const retryResult = await callAppsScript(
          {
            action: 'updateEmail',
            phone: matchedPhone,
            hashedPin: altHash,
            newEmail: newEmail.trim()
          },
          portalType
        );
        result = retryResult;
        if (retryResult?.success || !isInvalidPinResponse(retryResult)) {
          break;
        }
      }
    }

    return { success: result?.success, message: result?.message, updatedEmail: result?.updatedEmail };
  } catch (err: any) {
    return { success: false, message: err.message || 'Failed to update email.' };
  }
}
