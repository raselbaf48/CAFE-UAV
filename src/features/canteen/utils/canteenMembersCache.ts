/**
 * Lightweight Canteen Members Cache.
 * Synchronous, zero-dependency local storage and memory cache.
 */

import defaultCanteenMembersData from '../data/defaultCanteenMembers.json';

let inMemoryMembersCache: any[] | null = null;

export const CANTEEN_DELETED_MEMBERS_KEY = 'canteen_deleted_member_ids';

export function getMemberTombstoneKeys(m: any): string[] {
  if (!m || typeof m !== 'object') return [];
  const keys: string[] = [];
  const aid = String(m.airman_id || m.id || '').trim().toLowerCase();
  const rawBd = String(m['BD No'] || m.bdNo || '').trim().toLowerCase();
  const digits = rawBd.replace(/\D/g, '');
  const rank = String(m.Rank || m.rank || '').trim().toLowerCase();
  const surname = String(m.Surname || m.surname || m.Name || '').trim().toLowerCase();

  if (aid && aid !== 'airman-') keys.push(`aid:${aid}`);
  if (digits) keys.push(`bd:${digits}`);
  if (rank || surname) {
    keys.push(`sig:${rank}|${surname}|${rawBd}`);
    keys.push(`sig:${rank}|${surname}|${digits}`);
    if (rank === 'lac' || !rank) {
      keys.push(`sig:|${surname}|${rawBd}`);
      keys.push(`sig:lac|${surname}|${rawBd}`);
    }
    if (!digits && surname) {
      keys.push(`nobd:${surname}`);
    }
  }
  return Array.from(new Set(keys));
}

export function getDeletedMemberIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(CANTEEN_DELETED_MEMBERS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.map((x) => String(x).trim().toLowerCase()).filter(Boolean));
    }
  } catch {}
  return new Set();
}

export function saveDeletedMemberIds(ids: string[]): string[] {
  const unique = Array.from(new Set((ids || []).map((x) => String(x).trim().toLowerCase()).filter(Boolean)));
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(CANTEEN_DELETED_MEMBERS_KEY, JSON.stringify(unique));
    } catch {}
  }
  return unique;
}

export function recordDeletedMember(member: any): string[] {
  const existing = getDeletedMemberIds();
  for (const k of getMemberTombstoneKeys(member)) {
    existing.add(k.toLowerCase());
  }
  return saveDeletedMemberIds(Array.from(existing));
}

export function isMemberDeleted(member: any, deletedSet?: Set<string>): boolean {
  if (!member || typeof member !== 'object') return true;
  if (member.active === false) return true;
  if (member.setting_key || member.setting_value) return true;
  const digits = String(member['BD No'] || member.bdNo || '').replace(/\D/g, '');
  const surname = String(member.Surname || member.surname || member.Name || '').trim();
  if (!digits && !surname) return true;
  const set = deletedSet || getDeletedMemberIds();
  if (set.size === 0) return false;
  const keys = getMemberTombstoneKeys(member);
  return keys.some((k) => set.has(k.toLowerCase()));
}

export function deduplicateCanteenMembers(members: any[]): any[] {
  if (!Array.isArray(members)) return [];
  const seenBd = new Set<string>();
  const seenAirmanId = new Set<string>();
  const seenCivName = new Map<string, any>();
  const deletedSet = getDeletedMemberIds();
  const result: any[] = [];

  // Filter out any known orphaned ghost records like airman-3 when airman-10226 exists
  const has10226Akramul = members.some(m => {
    const bd = String(m['BD No'] || m.bdNo || '').replace(/\D/g, '');
    const sur = String(m.Surname || m.surname || m.Name || '').toLowerCase();
    return (bd === '10226' || m.airman_id === 'airman-10226') && sur.includes('akramul');
  });

  for (const m of members) {
    if (!m) continue;
    if (isMemberDeleted(m, deletedSet)) continue;
    const cleanBd = String(m['BD No'] || m.bdNo || '').replace(/\D/g, '').toLowerCase();
    const airmanId = String(m.airman_id || m.id || '').toLowerCase();
    const rank = String(m.Rank || m.rank || '').trim().toLowerCase();
    const surname = String(m.Surname || m.surname || m.Name || '').trim().toLowerCase();

    // If Akramul #10226 is present, drop old ghost #3 and LAC Nur Nobi BD #11
    if (has10226Akramul && surname.includes('akramul') && (cleanBd === '3' || airmanId === 'airman-3')) {
      continue;
    }
    if ((cleanBd === '11' || airmanId === 'airman-11') && surname.includes('nur nobi')) {
      continue;
    }

    // Check duplicate BD or airmanId and merge non-empty values
    if (cleanBd && seenBd.has(cleanBd)) {
      const existing = result.find(r => String(r['BD No'] || r.bdNo || '').replace(/\D/g, '').toLowerCase() === cleanBd);
      if (existing) {
        if (!existing.DP && m.DP) existing.DP = m.DP;
        if ((existing.Due === undefined || Number(existing.Due) === 0) && m.Due !== undefined && Number(m.Due) !== 0) {
          existing.Due = Number(m.Due);
          existing.baki = Number(m.Due);
        }
        if (!existing.Contact && (m.Contact || m['Mobile No'])) existing.Contact = m.Contact || m['Mobile No'];
        if (!existing.Name_BN && (m.Name_BN || m.name_bn)) existing.Name_BN = m.Name_BN || m.name_bn;
        if (!existing.Rank_BN && (m.Rank_BN || m.rank_bn)) existing.Rank_BN = m.Rank_BN || m.rank_bn;
      }
      continue;
    }
    if (airmanId && seenAirmanId.has(airmanId)) {
      const existing = result.find(r => String(r.airman_id || r.id || '').toLowerCase() === airmanId);
      if (existing) {
        if (!existing.DP && m.DP) existing.DP = m.DP;
        if ((existing.Due === undefined || Number(existing.Due) === 0) && m.Due !== undefined && Number(m.Due) !== 0) {
          existing.Due = Number(m.Due);
          existing.baki = Number(m.Due);
        }
        if (!existing.Contact && (m.Contact || m['Mobile No'])) existing.Contact = m.Contact || m['Mobile No'];
        if (!existing.Name_BN && (m.Name_BN || m.name_bn)) existing.Name_BN = m.Name_BN || m.name_bn;
        if (!existing.Rank_BN && (m.Rank_BN || m.rank_bn)) existing.Rank_BN = m.Rank_BN || m.rank_bn;
      }
      continue;
    }

    // Check duplicate Civilian staff with identical name
    if (rank === 'civ' || rank === '-' || rank === 'civilian') {
      const civKey = `${rank}_${surname}`;
      if (seenCivName.has(civKey)) {
        const existing = seenCivName.get(civKey);
        const existingBd = String(existing['BD No'] || existing.bdNo || '').replace(/\D/g, '');
        // Prefer longer/full service number over short 1-digit
        if (cleanBd.length > existingBd.length) {
          const idx = result.indexOf(existing);
          if (idx !== -1) {
            result[idx] = {
              ...m,
              DP: m.DP || existing.DP || '',
              Due: (m.Due !== undefined && Number(m.Due) !== 0) ? m.Due : (existing.Due || 0)
            };
            seenCivName.set(civKey, result[idx]);
            if (cleanBd) seenBd.add(cleanBd);
            if (airmanId) seenAirmanId.add(airmanId);
          }
        }
        continue;
      }
      seenCivName.set(civKey, m);
    }

    if (cleanBd) seenBd.add(cleanBd);
    if (airmanId) seenAirmanId.add(airmanId);
    result.push({ ...m });
  }
  return result;
}

/**
 * Returns cached members synchronously (0ms delay).
 * Checks memory first, then localStorage, seamlessly merging with bundled 79-member seed if partial/empty.
 */
export function getCanteenMembersCache(): any[] {
  if (inMemoryMembersCache && inMemoryMembersCache.length >= 70) {
    return deduplicateCanteenMembers(inMemoryMembersCache);
  }
  const bundledDefaults = Array.isArray(defaultCanteenMembersData) ? defaultCanteenMembersData : [];
  if (typeof window === 'undefined') return deduplicateCanteenMembers(bundledDefaults);
  try {
    const raw = localStorage.getItem('canteen_members_cache');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const merged = parsed.length < 70
          ? deduplicateCanteenMembers([...parsed, ...bundledDefaults])
          : deduplicateCanteenMembers(parsed);
        inMemoryMembersCache = merged;
        if (parsed.length < 70 && merged.length >= 70) {
          try {
            localStorage.setItem('canteen_members_cache', JSON.stringify(merged));
          } catch {}
        }
        return merged;
      }
    }
  } catch {}
  const initialClean = deduplicateCanteenMembers(bundledDefaults);
  inMemoryMembersCache = initialClean;
  try {
    if (initialClean.length > 0) {
      localStorage.setItem('canteen_members_cache', JSON.stringify(initialClean));
    }
  } catch {}
  return initialClean;
}

/**
 * Updates in-memory and local storage members cache.
 */
export function setCanteenMembersCache(members: any[]): void {
  if (!Array.isArray(members)) return;
  const bundledDefaults = Array.isArray(defaultCanteenMembersData) ? defaultCanteenMembersData : [];
  const baseList = members.length > 0 && members.length < 70
    ? [...members, ...bundledDefaults]
    : members;
  const cleaned = deduplicateCanteenMembers(baseList);
  inMemoryMembersCache = cleaned;
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem('canteen_members_cache', JSON.stringify(cleaned));
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent('canteen_members_updated', { detail: cleaned }));
      }, 0);
    } catch (e) {
      console.warn('[CanteenMembersCache] LocalStorage save warning:', e);
    }
  }
}
