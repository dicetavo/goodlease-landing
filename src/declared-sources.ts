/**
 * Réponses à « Comment avez-vous connu GoodLease ? », question facultative posée juste après la
 * création du compte, sur le site comme dans l'app. Les codes sont ceux du backend
 * (signup_attributions.declared_source, POST /api/analytics/declared-source) et du dashboard funnel.
 */
export const declaredSources = [
  { code: 'instagram', label: 'Instagram' },
  { code: 'facebook', label: 'Facebook' },
  { code: 'tiktok', label: 'TikTok' },
  { code: 'google', label: 'Google' },
  { code: 'ad', label: 'Une publicité' },
  { code: 'friend', label: 'Un ami / bouche-à-oreille' },
  { code: 'host_link', label: 'Un loueur m’a envoyé le lien' },
  { code: 'other', label: 'Autre' },
] as const;

export type DeclaredSource = (typeof declaredSources)[number]['code'];

/** Code connu, sinon rien : la question est facultative. */
export function declaredSourceCode(value: unknown): DeclaredSource | undefined {
  return declaredSources.find((source) => source.code === value)?.code;
}
