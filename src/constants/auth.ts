export const PRIMARY_ADMIN_EMAIL = 'wrenad24@gmail.com';

export function isPrimaryAdmin(email?: string | null): boolean {
  return Boolean(email && email.toLowerCase() === PRIMARY_ADMIN_EMAIL);
}
