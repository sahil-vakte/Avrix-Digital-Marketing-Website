import { resolve4 } from "node:dns/promises";
import { isIP } from "node:net";
import type { User } from "../db/schema";

export const smtpPorts = [465, 587] as const;
export const smtpHostname = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export function hasPersonalSmtp(user: Pick<User, "active" | "smtpHost" | "smtpPort" | "smtpUser" | "smtpPassEnc">) {
  return user.active && !!user.smtpHost && (user.smtpPort === 465 || user.smtpPort === 587)
    && !!user.smtpUser && !!user.smtpPassEnc;
}

export function isPublicSmtpIp(address: string) {
  if (isIP(address) !== 4) return false;
  const [a, b, c] = address.split(".").map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113));
}

export async function publicSmtpAddress(host: string) {
  if (!smtpHostname.test(host)) throw new Error("Enter a public SMTP hostname.");
  const addresses = await resolve4(host).catch(() => []);
  if (!addresses.length || addresses.some((address) => !isPublicSmtpIp(address)))
    throw new Error("The SMTP hostname must resolve to a public IPv4 address.");
  return addresses[0];
}
