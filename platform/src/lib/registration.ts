// Registration validation and normalisation. Pure: no I/O.
import type { EventConfig } from './config.ts';
import { parseVideoUrl, isVideoLink, type VideoLink } from './links.ts';

export function ageOn(dob: string, ref: string): number | null {
  const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob || '');
  const r = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ref || '');
  if (!a || !r) return null;
  const [y, m, d] = [+a[1], +a[2], +a[3]];
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  let age = +r[1] - y;
  if (+r[2] < m || (+r[2] === m && +r[3] < d)) age--;
  return age;
}

const isPhilippines = (country: string) => /^\s*((the |republic of the )?philippines|pilipinas|ph)\s*$/i.test(country);

/** `country` is the artist's own country: a local Philippine number ("0917…") only means +63 for someone in the Philippines. */
export function normalizeMobile(raw: string, country: string): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  const digits = s.replace(/[^\d+]/g, '');
  if (!/^\+?\d{7,15}$/.test(digits)) return null;
  if (isPhilippines(country)) {
    if (/^09\d{9}$/.test(digits)) return `+63${digits.slice(1)}`;
    if (/^639\d{9}$/.test(digits)) return `+${digits}`;
  }
  return digits;
}

/** An example in the format people in this country use. */
export const mobileExample = (country: string): string => (isPhilippines(country) ? '0917 123 4567' : 'your number with its country code, starting with +');

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
export const isEmail = (s: string) => EMAIL_RE.test(s) && s.length <= 200;

export interface MemberInput {
  name: string;
  dob: string;
  guardianName?: string;
  guardianRelationship?: string;
  guardianMobile?: string;
}

export interface GuardianInput {
  name: string;
  relationship: string;
  mobile: string;
  email: string;
  facebook: string;
}

export interface RegistrationInput {
  stageName: string;
  category: string;
  isGroup: boolean;
  contactName: string;
  dob: string;
  city: string;
  country: string;
  mobile: string;
  email: string;
  facebookContact: string;
  church: string;
  bio: string;
  videoUrl: string;
  members: MemberInput[];
  guardian: GuardianInput;
  guardianConsent: boolean;
  rulesAccepted: boolean;
  copyrightConfirmed: boolean;
  publishConsent: boolean;
  announcementsOptIn: boolean;
}

export interface NormalizedMember {
  name: string;
  dob: string;
  age: number;
}

export interface NormalizedGuardian {
  minorName: string;
  name: string;
  relationship: string;
  mobile: string;
  email: string | null;
  facebook: string | null;
}

export interface NormalizedRegistration {
  stageName: string;
  category: string;
  isGroup: boolean;
  contactName: string;
  dob: string;
  age: number;
  city: string;
  country: string;
  mobile: string | null;
  email: string | null;
  facebookContact: string;
  church: string | null;
  bio: string;
  video: VideoLink;
  members: NormalizedMember[];
  guardians: NormalizedGuardian[];
  guardianRequired: boolean;
  announcementsOptIn: boolean;
}

const clean = (s: unknown, max = 2000) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanMultiline = (s: unknown, max = 2000) =>
  String(s ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const truthy = (v: unknown) => v === true || v === 'on' || v === 'true' || v === '1' || v === 'yes';

/** Builds a RegistrationInput from submitted form fields. */
export function inputFromFields(get: (k: string) => string, membersJson: string): RegistrationInput {
  let members: MemberInput[] = [];
  try {
    const parsed = JSON.parse(membersJson || '[]');
    if (Array.isArray(parsed)) {
      members = parsed.slice(0, 50).map((m) => ({
        name: clean(m?.name, 100),
        dob: clean(m?.dob, 10),
        guardianName: clean(m?.guardianName, 100),
        guardianRelationship: clean(m?.guardianRelationship, 60),
        guardianMobile: clean(m?.guardianMobile, 30),
      }));
    }
  } catch {
    members = [];
  }
  return {
    stageName: get('stageName'),
    category: get('category'),
    isGroup: truthy(get('isGroup')),
    contactName: get('contactName'),
    dob: get('dob'),
    city: get('city'),
    country: get('country'),
    mobile: get('mobile'),
    email: get('email'),
    facebookContact: get('facebookContact'),
    church: get('church'),
    bio: get('bio'),
    videoUrl: get('videoUrl'),
    members,
    guardian: {
      name: get('guardianName'),
      relationship: get('guardianRelationship'),
      mobile: get('guardianMobile'),
      email: get('guardianEmail'),
      facebook: get('guardianFacebook'),
    },
    guardianConsent: truthy(get('guardianConsent')),
    rulesAccepted: truthy(get('rulesAccepted')),
    copyrightConfirmed: truthy(get('copyrightConfirmed')),
    publishConsent: truthy(get('publishConsent')),
    announcementsOptIn: truthy(get('announcementsOptIn')),
  };
}

export interface ValidationResult {
  errors: Record<string, string>;
  data: NormalizedRegistration | null;
}

/**
 * Validates a registration. `mode` "full" is a new registration; "correction" re-validates
 * an existing one (consents were recorded at registration and are not re-required).
 */
export function validateRegistration(input: RegistrationInput, c: EventConfig, mode: 'full' | 'correction' = 'full'): ValidationResult {
  const e: Record<string, string> = {};
  const stageName = clean(input.stageName, 60);
  const contactName = clean(input.contactName, 100);
  const city = clean(input.city, 80);
  const country = clean(input.country, 60);
  const facebookContact = clean(input.facebookContact, 200);
  const church = clean(input.church, 120) || null;
  const bio = cleanMultiline(input.bio, 1200);
  const category = clean(input.category, 60);
  const emailRaw = clean(input.email, 200).toLowerCase();
  const mobileRaw = clean(input.mobile, 30);

  if (stageName.length < 2) e.stageName = 'Please enter your artist or group name.';
  if (!c.categories.includes(category)) e.category = 'Please choose a performance category.';
  if (contactName.length < 3) e.contactName = 'Please enter your full name.';
  if (city.length < 2) e.city = 'Please enter your city or municipality.';
  if (country.length < 2) e.country = 'Please enter your country.';
  if (facebookContact.length < 3) e.facebookContact = 'Please enter your Facebook / Messenger name or profile link so we can reach you.';
  if (bio.length < 20) e.bio = 'Please write at least a sentence or two about yourself (20+ characters).';

  const mobile = mobileRaw ? normalizeMobile(mobileRaw, country) : null;
  if (mobileRaw && !mobile) e.mobile = `Please enter a valid mobile number, e.g. ${mobileExample(country)}.`;
  const email = emailRaw || null;
  if (email && !isEmail(email)) e.email = 'Please enter a valid email address, or leave it blank.';
  if (!mobileRaw && !emailRaw) e.mobile = 'Please give a mobile number or an email address (in addition to Facebook).';

  const age = ageOn(clean(input.dob, 10), c.age_reference_date);
  if (age === null) e.dob = 'Please enter your date of birth.';
  else if (age < c.min_age || age > c.max_age) {
    e.dob = `Artists must be ${c.min_age}–${c.max_age} years old on ${c.age_reference_date}. You would be ${age}.`;
  }

  const video = parseVideoUrl(input.videoUrl);
  if (!isVideoLink(video)) e.videoUrl = video.error;

  // Group members (performers other than the contact person).
  const members: NormalizedMember[] = [];
  const guardians: NormalizedGuardian[] = [];
  const isGroup = !!input.isGroup;
  if (isGroup) {
    const list = input.members.filter((m) => clean(m.name) || clean(m.dob));
    if (list.length < 1) e.members = 'A group needs at least one other performer listed.';
    if (list.length + 1 > c.group_max_members) e.members = `Groups may have at most ${c.group_max_members} performers in total.`;
    list.forEach((m, i) => {
      const name = clean(m.name, 100);
      const dob = clean(m.dob, 10);
      const a = ageOn(dob, c.age_reference_date);
      const key = `member_${i}`;
      if (name.length < 2) e[key] = `Performer ${i + 2}: please enter a name.`;
      else if (a === null) e[key] = `${name}: please enter a date of birth.`;
      else if (a < c.min_age || a > c.max_age) e[key] = `${name} must be ${c.min_age}–${c.max_age} on ${c.age_reference_date} (would be ${a}).`;
      if (a !== null && a < 18 && name) {
        const gName = clean(m.guardianName, 100);
        const gRel = clean(m.guardianRelationship, 60);
        const gMob = normalizeMobile(clean(m.guardianMobile, 30), country);
        if (gName.length < 3 || gRel.length < 2 || !gMob) {
          e[key] = `${name} is under 18: please give their parent/guardian's name, relationship and mobile number.`;
        } else {
          guardians.push({ minorName: name, name: gName, relationship: gRel, mobile: gMob, email: null, facebook: null });
        }
      }
      if (name && dob && a !== null) members.push({ name, dob, age: a });
    });
  }

  // Guardian for the contact person if under 18.
  if (age !== null && age < 18) {
    const g = input.guardian;
    const gName = clean(g.name, 100);
    const gRel = clean(g.relationship, 60);
    const gMobRaw = clean(g.mobile, 30);
    const gMob = normalizeMobile(gMobRaw, country);
    const gEmail = clean(g.email, 200).toLowerCase();
    if (gName.length < 3) e.guardianName = "Please enter your parent/guardian's full name.";
    if (gRel.length < 2) e.guardianRelationship = 'Please enter their relationship to you.';
    if (!gMob) e.guardianMobile = "Please enter your parent/guardian's mobile number.";
    if (gEmail && !isEmail(gEmail)) e.guardianEmail = 'Please enter a valid email address, or leave it blank.';
    if (!e.guardianName && !e.guardianRelationship && gMob) {
      guardians.unshift({
        minorName: contactName,
        name: gName,
        relationship: gRel,
        mobile: gMob,
        email: gEmail || null,
        facebook: clean(g.facebook, 200) || null,
      });
    }
  }

  const guardianRequired = (age !== null && age < 18) || members.some((m) => m.age < 18);
  if (mode === 'full') {
    if (guardianRequired && !input.guardianConsent) {
      e.guardianConsent = 'A parent/guardian must give consent for performers under 18.';
    }
    if (!input.rulesAccepted) e.rulesAccepted = 'Please accept the competition rules.';
    if (!input.copyrightConfirmed) e.copyrightConfirmed = 'Please confirm you have the rights to publish this performance.';
    if (!input.publishConsent) e.publishConsent = 'Please give permission to publish your approved photo, name and video.';
  }

  if (Object.keys(e).length || age === null || !isVideoLink(video)) return { errors: e, data: null };
  return {
    errors: {},
    data: {
      stageName,
      category,
      isGroup,
      contactName,
      dob: clean(input.dob, 10),
      age,
      city,
      country,
      mobile,
      email,
      facebookContact,
      church,
      bio,
      video,
      members,
      guardians,
      guardianRequired,
      announcementsOptIn: !!input.announcementsOptIn,
    },
  };
}

export interface CorrectionInput {
  stageName: string;
  category: string;
  bio: string;
  videoUrl: string;
  city: string;
  mobile: string;
  email: string;
  facebookContact: string;
}

export interface NormalizedCorrection {
  stageName: string;
  category: string;
  bio: string;
  video: VideoLink;
  city: string;
  mobile: string | null;
  email: string | null;
  facebookContact: string;
}

/** Fields an artist may change when an administrator requests a correction. */
export function validateCorrection(input: CorrectionInput, c: EventConfig, country: string): { errors: Record<string, string>; data: NormalizedCorrection | null } {
  const e: Record<string, string> = {};
  const stageName = clean(input.stageName, 60);
  const category = clean(input.category, 60);
  const bio = cleanMultiline(input.bio, 1200);
  const city = clean(input.city, 80);
  const facebookContact = clean(input.facebookContact, 200);
  const mobileRaw = clean(input.mobile, 30);
  const emailRaw = clean(input.email, 200).toLowerCase();
  if (stageName.length < 2) e.stageName = 'Please enter your artist or group name.';
  if (!c.categories.includes(category)) e.category = 'Please choose a performance category.';
  if (bio.length < 20) e.bio = 'Please write at least a sentence or two about yourself (20+ characters).';
  if (city.length < 2) e.city = 'Please enter your city or municipality.';
  if (facebookContact.length < 3) e.facebookContact = 'Please enter your Facebook / Messenger name or profile link.';
  const mobile = mobileRaw ? normalizeMobile(mobileRaw, country) : null;
  if (mobileRaw && !mobile) e.mobile = 'Please enter a valid mobile number.';
  if (emailRaw && !isEmail(emailRaw)) e.email = 'Please enter a valid email address, or leave it blank.';
  if (!mobileRaw && !emailRaw) e.mobile = 'Please give a mobile number or an email address.';
  const video = parseVideoUrl(input.videoUrl);
  if (!isVideoLink(video)) e.videoUrl = video.error;
  if (Object.keys(e).length || !isVideoLink(video)) return { errors: e, data: null };
  return { errors: {}, data: { stageName, category, bio, video, city, mobile, email: emailRaw || null, facebookContact } };
}

export function firstName(fullName: string): string {
  return (String(fullName || '').trim().split(/\s+/)[0] || 'there').slice(0, 40);
}
