export function chooseContest(ids: string[], stored: string, assigned: string) {
  if (stored && ids.includes(stored)) return stored;
  if (assigned && ids.includes(assigned)) return assigned;
  return ids[0] || "";
}
