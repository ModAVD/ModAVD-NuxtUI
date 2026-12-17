// The manager's instance boot bar uses per mille; its legacy setup and creation
// fields are already percentages. Do not infer units from the size of the value.
export function instanceProgressPercent(
  bootPermille: number | undefined,
  setupPercent: number | undefined,
  creationPercent: number | undefined,
): number {
  if (positive(bootPermille)) return Math.min(bootPermille, 1000) / 10
  if (positive(setupPercent)) return Math.min(setupPercent, 100)
  if (positive(creationPercent)) return Math.min(creationPercent, 100)
  return 0
}

function positive(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

// Job progress comes from its declared total, not the instance status fields.
export function jobProgressPercent(done: number | undefined, total: number | undefined, completed: boolean): number {
  if (!positive(total)) return completed ? 100 : 0
  return positive(done) ? Math.round(Math.min(1, done / total) * 100) : 0
}
