export const MAX_HP = 1_000_000

/** A hit can exhaust both a full health pool and the temporary pool. */
export function parseDamage(raw: string): number {
  const amount = Number(raw.trim())
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_HP * 2)
    throw new Error("Введите целый урон от 1 до 2 000 000.")
  return amount
}
