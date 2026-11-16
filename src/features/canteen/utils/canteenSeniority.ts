import { getLocalSeniorityMap } from './memberSeniority';
import { getDeletedMemberIds, isMemberDeleted } from './canteenMembersCache';

export function getCleanBdNo(val: any): string {
  if (!val) return '';
  return String(val).replace(/\D/g, '');
}

/**
 * Official BAF Rank Seniority Weighting:
 * 1. Commissioned Officers:
 *    ACM > AM > AVM > Air Cdre > Gp Capt > Wg Cdr > Sqn Ldr > Flt Lt > Flg Offr > Plt Offr
 * 2. JCOs (Junior Commissioned Officers):
 *    MWO > SWO > WO
 * 3. Airmen NCOs & ORs:
 *    Sgt > Cpl > LAC > AC-1 > AC-2 > AC
 * 4. NC(E)
 * 5. Civilians
 */
export const getRankWeight = (rankStr?: string): number => {
  if (!rankStr) return 999;
  const upper = rankStr.toUpperCase().trim();

  // 1. Commissioned Officers (Officers come FIRST)
  if (upper.includes('AIR CHIEF') || upper === 'ACM') return 1;
  if (upper.includes('AIR MSHL') || upper === 'AM') return 2;
  if (upper.includes('AVM') || upper.includes('AIR VICE')) return 3;
  if (upper.includes('AIR CDRE') || upper.includes('COMMODORE')) return 4;
  if (upper.includes('GP CAPT') || upper.includes('GROUP CAPTAIN')) return 5;
  if (upper.includes('WG CDR') || upper.includes('WING COMMANDER')) return 6;
  if (upper.includes('SQN LDR') || upper.includes('SQUADRON LEADER')) return 7;
  
  // Flight Lieutenant (Flt Lt)
  if (
    upper.includes('FLT LT') || 
    upper.includes('FLIGHT LIEUTENANT') || 
    upper.includes('FLT. LT') || 
    upper.includes('FLT-LT') ||
    upper === 'FLTLT'
  ) return 8;

  // Flying Officer (Flg Offr / Fg Offr) comes after Flt Lt
  if (
    upper.includes('FG OFFR') || 
    upper.includes('FLG OFFR') || 
    upper.includes('FLYING OFFICER') || 
    upper.includes('FLG. OFFR') || 
    upper.includes('FG. OFFR') || 
    upper.includes('FLG-OFFR') ||
    upper.includes('FG-OFFR') ||
    upper === 'FLGOFFR' ||
    upper === 'FGOFFR'
  ) return 9;

  // Pilot Officer (Plt Offr)
  if (
    upper.includes('PLT OFFR') || 
    upper.includes('PILOT OFFICER') || 
    upper.includes('PLT. OFFR') ||
    upper.includes('PLT-OFFR') ||
    upper === 'PLTOFFR'
  ) return 10;

  if (upper.includes('OFFR') || upper.includes('OFFICER')) return 11;

  // 2. JCOs (Junior Commissioned Officers come after Officers)
  if (upper === 'MWO' || upper.includes('MASTER WARRANT') || upper.includes('মাঃওঃঅঃ')) return 20;
  if (upper === 'SWO' || upper.includes('SENIOR WARRANT') || upper.includes('সিঃওঃঅঃ') || upper.includes('সিঃ ওঃ অঃ')) return 21;
  if (upper === 'WO' || upper.includes('WARRANT') || upper.includes('ওঃঅঃ')) return 22;

  // 3. Airmen NCOs & ORs (come after JCOs)
  if (upper === 'SGT' || upper.includes('SERGEANT') || upper.includes('সার্জেন্ট') || upper.includes('সার্জেণ্ট')) return 30;
  if (upper === 'CPL' || upper.includes('CORPORAL') || upper.includes('কর্পোরাল')) return 31;
  if (upper === 'LAC' || upper.includes('LEADING') || upper.includes('এলএসি')) return 32;
  if (upper === 'AC-1' || upper === 'AC1' || upper.includes('এসি-১')) return 33;
  if (upper === 'AC-2' || upper === 'AC2' || upper.includes('এসি-২')) return 34;
  if (upper === 'AC' || upper.includes('AIRCRAFTMAN') || upper.includes('এসি')) return 35;

  // 4. NC(E)
  if (upper.includes('NC(E)') || upper.includes('NCE')) return 40;

  // 5. Civilians
  if (upper.includes('CIV') || upper.includes('CIVILIAN') || upper.includes('বেসামরিক')) return 50;

  return 100;
};

export const getAirmanOfficeRankWeight = getRankWeight;

/**
 * Standard Canteen Seniority:
 * Strictly maintains Settings Member DB seniority order:
 * 1. Rank Seniority:
 *    Commissioned Officers (Flt Lt > Flg Offr > Plt Offr)
 *    > JCOs (MWO > SWO > WO)
 *    > Airmen (Sgt > Cpl > LAC > AC-1 > AC-2 > AC)
 *    > NC(E) > Civilians
 * 2. Within the same rank:
 *    Lower BD Number = more senior (bdA - bdB)
 */
/**
 * Strictly deduplicates members by BD No and airman_id, merging fields
 * so that no two members ever share the same identifier or key.
 */
export function deduplicateCanteenMembers(members: any[]): any[] {
  if (!Array.isArray(members) || members.length === 0) return [];
  const deletedSet = getDeletedMemberIds();
  const uniqueList: any[] = [];

  for (const m of members) {
    if (!m || typeof m !== 'object') continue;
    if (isMemberDeleted(m, deletedSet)) continue;
    const cleanBd = String(m['BD No'] || m.bdNo || m.airman_id || '').replace(/\D/g, '');
    if (cleanBd === '48456') continue;
    const rawSur = String(m.Surname || m.surname || m.Name || '').trim();
    if (!cleanBd && !rawSur) continue;

    const rawAirmanId = String(m.airman_id || '').trim();
    const effectiveAirmanId = rawAirmanId || (cleanBd ? `airman-${cleanBd}` : '');
    const cleanAid = effectiveAirmanId.toLowerCase();

    const existingIdx = uniqueList.findIndex((item) => {
      const iBd = String(item['BD No'] || item.bdNo || item.airman_id || '').replace(/\D/g, '');
      const iAid = String(item.airman_id || (iBd ? `airman-${iBd}` : '')).trim().toLowerCase();
      if (cleanBd && iBd && cleanBd === iBd) return true;
      if (cleanAid && iAid && cleanAid === iAid) return true;

      // Also merge civilian members with the same name to prevent duplicates on BD No change
      const mRank = String(m.Rank || m.rank || '').toUpperCase();
      const iRank = String(item.Rank || item.rank || '').toUpperCase();
      const isCivilian = mRank.includes('CIV') || mRank.includes('বেসামরিক') || iRank.includes('CIV') || iRank.includes('বেসামরিক');
      const mName = String(m.Surname || m.Name || '').toLowerCase().trim();
      const iName = String(item.Surname || item.Name || '').toLowerCase().trim();
      if (isCivilian && mName && iName && mName === iName) return true;

      return false;
    });

    const normalizedMember = {
      ...m,
      airman_id: effectiveAirmanId || (cleanBd ? `airman-${cleanBd}` : `mem_${uniqueList.length + 1}`),
      "BD No": m['BD No'] ? String(m['BD No']).trim() : cleanBd,
    };

    if (existingIdx >= 0) {
      const existing = uniqueList[existingIdx];
      const resolvedBd = m['BD No'] ? String(m['BD No']).trim() : (cleanBd || existing['BD No']);
      const resolvedAid = effectiveAirmanId || existing.airman_id;

      uniqueList[existingIdx] = {
        ...existing,
        ...normalizedMember,
        airman_id: resolvedAid,
        "BD No": resolvedBd,
        Due: normalizedMember.Due !== undefined ? Number(normalizedMember.Due) : existing.Due,
        due: normalizedMember.Due !== undefined ? Number(normalizedMember.Due) : existing.Due,
        baki: normalizedMember.Due !== undefined ? Number(normalizedMember.Due) : existing.Due,
        Contact: normalizedMember.Contact || normalizedMember['Mobile No'] || existing.Contact || existing['Mobile No'] || '',
        DP: normalizedMember.DP || existing.DP || '',
        Surname: normalizedMember.Surname || existing.Surname || '',
        Rank: normalizedMember.Rank || existing.Rank || '',
        Role: normalizedMember.Role || existing.Role || 'Member',
        Name_BN: normalizedMember.Name_BN || normalizedMember.name_bn || existing.Name_BN || existing.name_bn,
        Rank_BN: normalizedMember.Rank_BN || normalizedMember.rank_bn || existing.Rank_BN || existing.rank_bn
      };
    } else {
      uniqueList.push(normalizedMember);
    }
  }

  return uniqueList;
}

export function sortCanteenMembersByOfficeSeniority(members: any[]): any[] {
  if (!Array.isArray(members) || members.length <= 1) return members || [];

  const deduplicated = deduplicateCanteenMembers(members);
  const localMap = getLocalSeniorityMap();

  return deduplicated.sort((a, b) => {
    const rankA = a.Rank || a.rank || '';
    const rankB = b.Rank || b.rank || '';
    const weightA = getRankWeight(rankA);
    const weightB = getRankWeight(rankB);

    // 1. Military Rank Hierarchy (Whichever rank is senior comes first)
    if (weightA !== weightB) {
      return weightA - weightB;
    }

    // 2. Custom Seniority (Explicit seniority assigned from EditMemberSeniorityModal or database)
    const bdAStr = String(a['BD No'] || a.bdNo || a.airman_id || '').replace(/\D/g, '');
    const bdBStr = String(b['BD No'] || b.bdNo || b.airman_id || '').replace(/\D/g, '');

    const rawSenA = a.seniority !== undefined && a.seniority !== null && !isNaN(Number(a.seniority))
      ? Number(a.seniority)
      : (a.Seniority !== undefined && a.Seniority !== null && !isNaN(Number(a.Seniority))
        ? Number(a.Seniority)
        : (bdAStr && localMap[bdAStr] !== undefined ? localMap[bdAStr] : undefined));

    const rawSenB = b.seniority !== undefined && b.seniority !== null && !isNaN(Number(b.seniority))
      ? Number(b.seniority)
      : (b.Seniority !== undefined && b.Seniority !== null && !isNaN(Number(b.Seniority))
        ? Number(b.Seniority)
        : (bdBStr && localMap[bdBStr] !== undefined ? localMap[bdBStr] : undefined));

    if (rawSenA !== undefined && rawSenB !== undefined && rawSenA !== rawSenB) {
      return rawSenA - rawSenB;
    }
    if (rawSenA !== undefined && rawSenB === undefined) return -1;
    if (rawSenA === undefined && rawSenB !== undefined) return 1;

    // 3. Within the same rank with no differing custom seniority: lower BD Number = more senior / comes first
    const numA = parseInt(bdAStr, 10);
    const numB = parseInt(bdBStr, 10);

    const validNumA = !isNaN(numA) && numA > 0;
    const validNumB = !isNaN(numB) && numB > 0;

    if (validNumA && validNumB && numA !== numB) {
      return numA - numB;
    }
    if (validNumA && !validNumB) return -1;
    if (!validNumA && validNumB) return 1;

    // Fallback if BD numbers are identical or non-numeric: alphabetical by surname
    return String(a.Surname || '').localeCompare(String(b.Surname || ''));
  });
}

/**
 * Ensures all members have sequential 1..N seniority numbers
 * based on their current rank order and seniority / BD No order.
 */
export function normalizeCanteenMembersSeniority(members: any[]): any[] {
  const sorted = sortCanteenMembersByOfficeSeniority(members);
  return sorted.map((member, index) => ({
    ...member,
    seniority: index + 1,
    Seniority: index + 1
  }));
}

/**
 * Calculates the valid seniority bounds (min and max) that a member
 * of a given rank can occupy in the unit.
 */
export function getCanteenRankSeniorityRange(
  members: any[],
  rank: string
): { minSeniority: number; maxSeniority: number; totalInRank: number } {
  const normalized = normalizeCanteenMembersSeniority(members);
  const matching = normalized.filter((m) => String(m.Rank || m.rank || '').trim() === String(rank || '').trim());
  if (matching.length === 0) {
    const rankWeight = getRankWeight(rank);
    let insertionPos = 1;
    for (const m of normalized) {
      const mWeight = getRankWeight(m.Rank || m.rank);
      if (mWeight < rankWeight) {
        insertionPos = (m.seniority || 0) + 1;
      }
    }
    return { minSeniority: insertionPos, maxSeniority: insertionPos, totalInRank: 0 };
  }

  const seniorities = matching.map((m) => m.seniority || 0);
  return {
    minSeniority: Math.min(...seniorities),
    maxSeniority: Math.max(...seniorities),
    totalInRank: matching.length,
  };
}

/**
 * Resolves a requested seniority number into a valid unit seniority position
 * that never violates military rank hierarchy, exactly as in office app's Biodata Register:
 * - If user gives 1 (or <= minSeniority), they become the seniormost of that rank.
 * - If user gives a rank-relative position (1..totalInRank) that is less than minSeniority,
 *   it maps to that position within the rank (e.g. 1st of rank -> minSeniority).
 * - Clamps strictly between minSeniority and maxSeniority of that rank.
 */
export function resolveCanteenTargetSeniority(
  members: any[],
  rank: string,
  inputSeniority: number
): {
  resolvedSeniority: number;
  relativeRankIndex: number;
  minRankSeniority: number;
  maxRankSeniority: number;
  totalInRank: number;
} {
  const range = getCanteenRankSeniorityRange(members, rank);
  const { minSeniority, maxSeniority, totalInRank } = range;

  if (totalInRank === 0) {
    return {
      resolvedSeniority: minSeniority,
      relativeRankIndex: 1,
      minRankSeniority: minSeniority,
      maxRankSeniority: maxSeniority,
      totalInRank: 0,
    };
  }

  let resolved = inputSeniority;

  // If user entered a rank-relative number (e.g. 1 for 1st in rank, 2 for 2nd in rank)
  if (inputSeniority >= 1 && inputSeniority <= totalInRank && inputSeniority < minSeniority) {
    resolved = minSeniority + inputSeniority - 1;
  } else {
    // Clamp to valid range for this rank (never jump higher ranks or fall below lower ranks)
    resolved = Math.max(minSeniority, Math.min(inputSeniority, maxSeniority));
  }

  const relativeIndex = resolved - minSeniority + 1;

  return {
    resolvedSeniority: resolved,
    relativeRankIndex: relativeIndex,
    minRankSeniority: minSeniority,
    maxRankSeniority: maxSeniority,
    totalInRank,
  };
}

/**
 * Reorders a canteen member's seniority within the allowed bounds of their rank:
 * Higher ranks (above this rank) and lower ranks (below this rank) remain undisturbed.
 * Intermediate members of the same rank shift smoothly up or down.
 */
export function reorderCanteenMemberSeniority(
  members: any[],
  targetBdOrId: string,
  newSeniority: number
): { updatedMembers: any[]; changedMembers: any[] } {
  const baseList = normalizeCanteenMembersSeniority(members);
  const cleanTargetBd = String(targetBdOrId || '').replace(/\D/g, '');
  const targetIndex = baseList.findIndex(
    (m) =>
      (m.airman_id && String(m.airman_id).toLowerCase() === String(targetBdOrId).toLowerCase()) ||
      (cleanTargetBd && String(m['BD No'] || m.bdNo || '').replace(/\D/g, '') === cleanTargetBd)
  );

  if (targetIndex === -1) {
    return { updatedMembers: baseList, changedMembers: [] };
  }

  const target = baseList[targetIndex];
  const oldSeniority = target.seniority || (targetIndex + 1);
  const rank = target.Rank || target.rank || '';

  const { resolvedSeniority } = resolveCanteenTargetSeniority(baseList, rank, newSeniority);

  if (oldSeniority === resolvedSeniority) {
    return { updatedMembers: baseList, changedMembers: [] };
  }

  const changedMembers: any[] = [];

  const adjustedList = baseList.map((m) => {
    const isTarget =
      (m.airman_id && String(m.airman_id).toLowerCase() === String(targetBdOrId).toLowerCase()) ||
      (cleanTargetBd && String(m['BD No'] || m.bdNo || '').replace(/\D/g, '') === cleanTargetBd);

    if (isTarget) {
      const updated = { ...m, seniority: resolvedSeniority, Seniority: resolvedSeniority };
      changedMembers.push(updated);
      return updated;
    }

    const currentSen = m.seniority || 0;
    if (oldSeniority > resolvedSeniority) {
      // Moving up in seniority (e.g. from 20 -> 10)
      if (currentSen >= resolvedSeniority && currentSen < oldSeniority) {
        const updated = { ...m, seniority: currentSen + 1, Seniority: currentSen + 1 };
        changedMembers.push(updated);
        return updated;
      }
    } else {
      // Moving down in seniority (e.g. from 10 -> 20)
      if (currentSen <= resolvedSeniority && currentSen > oldSeniority) {
        const updated = { ...m, seniority: currentSen - 1, Seniority: currentSen - 1 };
        changedMembers.push(updated);
        return updated;
      }
    }

    return m;
  });

  const finalSorted = normalizeCanteenMembersSeniority(adjustedList);
  return { updatedMembers: finalSorted, changedMembers };
}

/**
 * Identify Commissioned Officers
 */
export const isOfficerMember = (member: any): boolean => {
  const rank = String(member?.Rank || member?.rank || '').toUpperCase().trim();
  const officerRanks = [
    'AIR CHIEF MSHL', 'AIR MSHL', 'AVM', 'AIR CDRE', 'GP CAPT', 
    'WG CDR', 'SQN LDR', 'FLT LT', 'FLG OFFR', 'FG OFFR', 'PLT OFFR'
  ];
  return officerRanks.some(r => rank.includes(r)) || /officer|commander|leader|captain/i.test(rank);
};

/**
 * Identify Civilian Members (Civ, Cook, Staff, Unit Guest, Civilian)
 */
export const isCivilianMember = (member: any): boolean => {
  if (isOfficerMember(member)) return false;
  const rank = String(member?.Rank || member?.rank || '').toUpperCase().trim();
  const role = String(member?.Role || member?.role || '').toUpperCase().trim();
  const surname = String(member?.Surname || member?.name || '').toLowerCase().trim();
  return (
    rank === 'CIV' || 
    rank.includes('CIV') || 
    rank.includes('CIVILIAN') || 
    rank.includes('বেসামরিক') || 
    rank.includes('সিভিলিয়ান') || 
    rank === '-' ||
    role.includes('CIV') || 
    role === 'COOK' ||
    surname === 'unit guest' ||
    surname.includes('guest')
  );
};

/**
 * Identify Airmen (JCOs, NCOs, ORs: MWO, SWO, WO, Sgt, Cpl, LAC, AC)
 */
export const isAirmanMember = (member: any): boolean => {
  return !isOfficerMember(member) && !isCivilianMember(member);
};

/**
 * Robust matcher to ensure 100% accurate link between canteen member and transaction records
 */
export const isTxBelongingToMember = (member: any, tx: any): boolean => {
  if (!member || !tx) return false;

  // 1st Priority: BD Number
  // Multiple members can share the same Name/Rank (e.g., multiple "Jahid"),
  // but BD Numbers are strictly unique and must never cross-match.
  const mBdClean = String(member['BD No'] || member.bdNo || member.bd_no || '').replace(/\D/g, '');
  const txBdClean = String(tx.bdNo || tx['BD No'] || tx.bd_no || '').replace(/\D/g, '');
  const mBdCleanNoZero = mBdClean.replace(/^0+/, '');
  const txBdCleanNoZero = txBdClean.replace(/^0+/, '');

  if (mBdClean && txBdClean) {
    return mBdClean === txBdClean || (mBdCleanNoZero && mBdCleanNoZero === txBdCleanNoZero);
  }

  // If member has a BD number, but transaction has no explicit BD field:
  if (mBdClean && !txBdClean) {
    if (tx.memberName) {
      const txName = String(tx.memberName).toLowerCase();
      // Match ONLY if transaction memberName explicitly states this member's BD number
      if (
        txName.includes(`bd/${mBdClean}`) ||
        txName.includes(`bd-${mBdClean}`) ||
        txName.includes(`bd ${mBdClean}`) ||
        (mBdCleanNoZero && (txName.includes(`bd/${mBdCleanNoZero}`) || txName.includes(`bd ${mBdCleanNoZero}`)))
      ) {
        return true;
      }
    }
    // Member has a BD number, so NEVER match by surname alone!
    return false;
  }

  // If transaction has a BD number, but member does not:
  if (!mBdClean && txBdClean) {
    return false;
  }

  // Airman ID match only when neither record had a clean BD number
  const mAirman = String(member.airman_id || member.airmanId || '').trim().toLowerCase();
  const txAirman = String(tx.airman_id || tx.airmanId || '').trim().toLowerCase();
  if (mAirman && txAirman && mAirman === txAirman) return true;

  // Fallback: only when NEITHER member NOR transaction has any BD number
  const mSurname = String(member['Surname'] || member.surname || '').trim().toLowerCase();
  const mRank = String(member['Rank'] || member.rank || '').trim().toLowerCase();
  if (mSurname && tx.memberName) {
    const txName = String(tx.memberName).toLowerCase();
    if (txName.includes(mSurname) && (!mRank || mRank === '-' || txName.includes(mRank))) {
      return true;
    }
  }

  return false;
};
