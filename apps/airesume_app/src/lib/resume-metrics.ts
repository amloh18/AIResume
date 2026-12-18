export function mapExperienceLevelToSeniority(level?: string): string | null {
  if (!level) return null;
  const normalized = String(level).trim().toLowerCase();
  if (normalized === 'entry' || normalized === 'junior') return 'beginner';
  if (normalized === 'mid' || normalized === 'middle' || normalized === 'mid-level') return 'professional';
  if (normalized === 'senior') return 'senior';
  if (normalized === 'executive' || normalized === 'lead' || normalized === 'principal') return 'executive';
  return null;
}

export function isDeepEqual(a: any, b: any): boolean {
  if (a === b) return true;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!isDeepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a).filter((k) => a[k] !== undefined);
  const keysB = Object.keys(b).filter((k) => b[k] !== undefined);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (!isDeepEqual(a[key], b[key])) return false;
  }
  return true;
}

export function extractCvIdFromResponse(result: any): string | null {
  const cvId =
    result?.data?.cv?.id ||
    result?.data?.cv?._id ||
    result?.data?.id ||
    result?.cv?.id ||
    result?.cv?._id ||
    result?.id ||
    null;

  if (cvId) {
    return String(cvId);
  }

  return null;
}
