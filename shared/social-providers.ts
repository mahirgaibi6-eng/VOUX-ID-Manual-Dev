export const socialProviders = [
  { id: 'google', name: 'Google' },
  { id: 'microsoft', name: 'Microsoft' },
  { id: 'facebook', name: 'Facebook' },
  { id: 'apple', name: 'Apple' },
  { id: 'organization', name: 'Organization SSO' },
] as const;

export type SocialProvider = typeof socialProviders[number]['id'];

export function socialRoute(provider: SocialProvider): string {
  return provider === 'google' ? 'social' : 'social/' + provider;
}
