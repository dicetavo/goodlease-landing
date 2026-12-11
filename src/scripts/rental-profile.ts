export type RentalAction = 'PUBLISH' | 'BOOK';
export type RentalProfileField = 'username' | 'phone' | 'birthDate';
type RentalProfile = Partial<Record<RentalProfileField, unknown>> & { needsUsername?: boolean };

/** Même date limite que LocalDate.minusYears(18), y compris le 29 février. */
export function latestAdultBirthDate(today = new Date()): string {
  const month = today.getMonth();
  const cutoff = new Date(Date.UTC(today.getFullYear() - 18, month, today.getDate()));
  if (cutoff.getUTCMonth() !== month) cutoff.setUTCDate(0);
  return cutoff.toISOString().slice(0, 10);
}

/** Accepte aussi les anciens numéros nationaux et les numéros internationaux formatés.
 * Certains anciens comptes ont un identifiant OAuth à la place du téléphone. */
export function hasContactPhone(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const digits = value.replace(/[ \t\n\v\f\r.()-]/g, '');
  return /^(?:0?[1-9][0-9]{8}|(?:\+|00)[1-9][0-9]{6,14})$/.test(digits);
}

export function missingRentalProfileFields(action: RentalAction, profile: RentalProfile, adultLimit: string): RentalProfileField[] {
  const missing: RentalProfileField[] = [];
  if (profile.needsUsername || typeof profile.username !== 'string' || !profile.username.trim()) missing.push('username');
  if (action === 'PUBLISH' && !hasContactPhone(profile.phone)) missing.push('phone');
  const birth = typeof profile.birthDate === 'string' ? profile.birthDate : '';
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(birth)
    ? new Date(birth + 'T00:00:00Z') : undefined;
  if (!parsed || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== birth || birth > adultLimit) {
    missing.push('birthDate');
  }
  return missing;
}

export class ProfileCompletionRequired extends Error {
  readonly fields: RentalProfileField[];

  constructor(message: string, fields: unknown) {
    super(message);
    this.fields = Array.isArray(fields) ? fields.filter((field): field is RentalProfileField =>
      field === 'username' || field === 'phone' || field === 'birthDate') : [];
  }
}
