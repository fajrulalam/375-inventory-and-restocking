export const profileCategories = {
  student: "Mahasiswa",
  employee: "Staff / Guru / Dosen",
  santri: "Santri",
  unknown: "Category not recorded",
} as const;

export type ProfileCategory = keyof typeof profileCategories;

export type ProfileDimension =
  | "faculty"
  | "major"
  | "cohort"
  | "institution"
  | "department"
  | "workLocation"
  | "ageBand"
  | "school"
  | "dormitory";

export interface MemberProfile {
  category: ProfileCategory;
  dimensions: Partial<Record<ProfileDimension, string>>;
  age: number | null;
}

export interface MemberProfileResponse {
  profiles: [string, MemberProfile][];
  affiliations: "live" | "partial" | "disabled";
}

export const PROFILE_BATCH_SIZE = 100;

export interface ProfileFilter {
  category: ProfileCategory;
  dimension?: ProfileDimension;
  value?: string;
  label: string;
}

export function matchesProfile(profile: MemberProfile | undefined, filter: ProfileFilter) {
  if ((profile?.category ?? "unknown") !== filter.category) return false;
  return !filter.dimension || (profile?.dimensions[filter.dimension] ?? "") === filter.value;
}

export async function fetchMemberProfiles(
  ids: string[],
  pageOptions: { testing: boolean; asOf: string },
  token: string,
  signal: AbortSignal,
) {
  const batches = [];
  for (let start = 0; start < ids.length; start += PROFILE_BATCH_SIZE) {
    batches.push(ids.slice(start, start + PROFILE_BATCH_SIZE));
  }
  const results = await Promise.all(batches.map(async (ids) => {
    const response = await fetch("/api/customer-analytics/member-profiles", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ ids, ...pageOptions }),
      signal,
    });
    if (response.status === 403) return null;
    if (!response.ok) throw new Error("Member profiles unavailable");
    return await response.json() as MemberProfileResponse;
  }));

  if (results.some((result) => result === null)) return null;
  const profiles = new Map<string, MemberProfile>();
  let incompleteSources = false;
  for (const result of results) {
    if (!result) continue;
    if (!pageOptions.testing && result.affiliations !== "live") incompleteSources = true;
    for (const [id, profile] of result.profiles) profiles.set(id, profile);
  }
  return { profiles, incompleteSources };
}
