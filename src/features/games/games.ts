// /roll and /flip. The result goes out as an ordinary text message, so every
// Matrix app can read it, with the same result as data in GAME_FIELD, which
// Hyper draws as a card. Whoever rolls picks the number on their own device:
// a modified client could cheat, as nothing in Matrix can prove a roll fair.

/** Extra field on the message. Also in src-tauri/src/matrix/timeline.rs. */
export const GAME_FIELD = "io.hyper.game";

export type Game = { /** Tells two equal rolls apart. */ id: string } & (
  | { type: "roll"; min: number; max: number; result: number }
  | { type: "flip"; result: "heads" | "tails" }
);

const MAX_ROLL = 1_000_000; // as in World of Warcraft
const USAGE = "Use /roll for 1 to 100, /roll 20 for 1 to 20, or /roll 5-20. The highest is 1,000,000.";

/** A fair whole number from 0 up to (not including) `n`. */
function random(n: number): number {
  const limit = Math.floor(2 ** 32 / n) * n; // above this, low numbers would come up more often
  const [value] = crypto.getRandomValues(new Uint32Array(1));
  return value < limit ? value % n : random(n);
}

/** Shown as you type "/". */
export const COMMANDS = [
  { name: "roll", usage: "20 or 5-20", about: "Roll a number from 1 to 100, or your own range", icon: "dice" },
  { name: "flip", usage: "", about: "Flip a coin", icon: "coin" },
] as const;
export type Command = (typeof COMMANDS)[number];

type Parsed = { type: "roll"; min: number; max: number } | { type: "flip" } | { error: string };
function parse(text: string): Parsed | null {
  const match = /^\/(roll|flip)(?:\s+(.*))?$/is.exec(text.trim());
  if (!match) return null;
  const args = match[2]?.trim() ?? "";
  if (match[1].toLowerCase() === "flip") return args ? { error: "Use /flip on its own." } : { type: "flip" };
  const range = /^(?:(\d{1,7})(?:\s*-\s*|\s+))?(\d{1,7})$/.exec(args || "100");
  const min = Number(range?.[1] ?? 1);
  const max = Number(range?.[2]);
  return !range || max > MAX_ROLL || min > max || max < 1 ? { error: USAGE } : { type: "roll", min, max };
}

/** What a typed message does, if it's one of the commands. It rolls right away. */
export function runCommand(text: string): { game: Game } | { error: string } | null {
  const command = parse(text);
  if (!command || "error" in command) return command;
  const id = random(2 ** 32).toString(16).padStart(8, "0");
  if (command.type === "flip") return { game: { id, type: "flip", result: random(2) ? "heads" : "tails" } };
  const { min, max } = command;
  return { game: { id, type: "roll", min, max, result: min + random(max - min + 1) } };
}

/** What Enter will do with a command that's past its name ("/roll 2"). */
export function commandHint(text: string): string | undefined {
  if (!/^\/\w+\s/.test(text)) return;
  const command = parse(text);
  if (!command) return;
  if ("error" in command) return command.error;
  return command.type === "flip" ? "Press Enter to flip a coin" : `Press Enter to roll ${command.min.toLocaleString()} to ${command.max.toLocaleString()}`;
}

/** The message as other apps show it, after your name. */
export const gameText = (g: Game) =>
  g.type === "roll" ? `🎲 rolled ${g.result} (${g.min}-${g.max})` : `🪙 flipped ${g.result}`;

/** Checks the data on a message, which could say anything. */
export function readGame(value: unknown): Game | undefined {
  if (!value || typeof value !== "object") return;
  const { id, type, min, max, result } = value as Record<string, unknown>;
  if (typeof id !== "string" || !/^[\w-]{4,32}$/.test(id)) return;
  if (type === "flip") return result === "heads" || result === "tails" ? { id, type, result } : undefined;
  if (type !== "roll" || ![min, max, result].every(Number.isSafeInteger)) return;
  const roll = { id, type, min: min as number, max: max as number, result: result as number } as const;
  return roll.min >= 0 && roll.min <= roll.result && roll.result <= roll.max && roll.max <= MAX_ROLL ? roll : undefined;
}
