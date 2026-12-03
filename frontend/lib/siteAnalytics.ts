import {
  recordSiteAnalyticsEvent,
  type SiteAnalyticsEventName,
} from './api';

const COOKIE_CHOICE_KEY = 'siteCookieChoice';
const LEGACY_CONSENT_KEY = 'siteAnalyticsConsent';
const VISITOR_KEY = 'siteAnalyticsVisitorId';
const VISITOR_CREATED_KEY = 'siteAnalyticsVisitorCreatedAt';
const SESSION_KEY = 'siteAnalyticsSessionId';
const VISITOR_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;

function createUuid(): string | null {
  if (typeof crypto === 'undefined' || !crypto.getRandomValues) return null;
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function getOrCreateId(storage: Storage, key: string): string | null {
  const existing = storage.getItem(key);
  if (existing) return existing;
  const id = createUuid();
  if (id) storage.setItem(key, id);
  return id;
}

export type SiteCookieChoice = 'all' | 'necessary';

export function getSiteCookieChoice(): SiteCookieChoice | null {
  try {
    const savedChoice = localStorage.getItem(COOKIE_CHOICE_KEY);
    if (savedChoice === 'all' || savedChoice === 'necessary') return savedChoice;

    const legacyChoice = localStorage.getItem(LEGACY_CONSENT_KEY);
    if (legacyChoice === 'accepted' || legacyChoice === 'declined') {
      const migratedChoice = legacyChoice === 'accepted' ? 'all' : 'necessary';
      localStorage.setItem(COOKIE_CHOICE_KEY, migratedChoice);
      localStorage.removeItem(LEGACY_CONSENT_KEY);
      return migratedChoice;
    }

    return null;
  } catch {
    return null;
  }
}

export function saveSiteCookieChoice(choice: SiteCookieChoice): boolean {
  try {
    localStorage.setItem(COOKIE_CHOICE_KEY, choice);
    return true;
  } catch (error) {
    console.error('Unable to save cookie preference.', error);
    return false;
  }
}

export function trackSiteEvent(
  eventName: SiteAnalyticsEventName,
  options: {
    pagePath?: string;
    subjectType?: 'product' | 'kit';
    subjectId?: string;
    quizStep?: number;
  } = {},
): void {
  if (typeof window === 'undefined') return;

  try {
    const visitorCreatedAt = Number(localStorage.getItem(VISITOR_CREATED_KEY) || 0);
    if (!visitorCreatedAt || Date.now() - visitorCreatedAt >= VISITOR_MAX_AGE_MS) {
      localStorage.removeItem(VISITOR_KEY);
      const newVisitorId = createUuid();
      if (!newVisitorId) return;
      localStorage.setItem(VISITOR_KEY, newVisitorId);
      localStorage.setItem(VISITOR_CREATED_KEY, String(Date.now()));
    }
    const visitorId = getOrCreateId(localStorage, VISITOR_KEY);
    const sessionId = getOrCreateId(sessionStorage, SESSION_KEY);
    const eventId = createUuid();
    if (!visitorId || !sessionId || !eventId) return;

    recordSiteAnalyticsEvent({
      event_id: eventId,
      visitor_id: visitorId,
      session_id: sessionId,
      event_name: eventName,
      ...(options.pagePath ? { page_path: options.pagePath } : {}),
      ...(options.subjectType ? { subject_type: options.subjectType } : {}),
      ...(options.subjectId ? { subject_id: options.subjectId } : {}),
      ...(options.quizStep ? { quiz_step: options.quizStep } : {}),
    });
  } catch (error) {
    if (process.env.NODE_ENV === 'development') {
      console.warn('Unable to prepare analytics event.', error);
    }
  }
}

export function shouldTrackPage(pathname: string): boolean {
  return !/^\/(?:admin|account|login|register|verify-email|forgot-password|reset-password|unsubscribe|track|cart|success|quiz|results|sizing|contact)(?:\/|$)/.test(pathname);
}
