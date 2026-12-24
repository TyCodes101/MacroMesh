import { createHash } from 'node:crypto';
import { isIP } from 'node:net';

export function rateIdentity(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * One home or phone gets a whole /64 block of IPv6 addresses and can switch between them freely, so the block counts
 * as one address. An IPv4 address written as IPv6 (::ffff:1.2.3.4) stays that one IPv4 address.
 */
function ipv6Network(address: string) {
  const host = new URL('http://[' + address.split('%')[0] + ']').hostname.slice(1, -1);
  const mapped = host.match(/^::ffff:([\da-f]+):([\da-f]+)$/);
  if (mapped) {
    const [high, low] = [parseInt(mapped[1], 16), parseInt(mapped[2], 16)];
    return [high >> 8, high & 255, low >> 8, low & 255].join('.');
  }
  const [head, tail] = host.split('::').map((part) => part.split(':').filter(Boolean));
  const groups = tail ? [...head, ...Array<string>(8 - head.length - tail.length).fill('0'), ...tail] : head;
  return groups.slice(0, 4).join(':') + '::/64';
}

export function clientIp(headers: Headers) {
  const values = ['x-vercel-forwarded-for', 'x-forwarded-for', 'x-real-ip'];
  for (const name of values) {
    const candidate = headers.get(name)?.split(',')[0]?.trim();
    if (!candidate) continue;
    const family = isIP(candidate);
    if (family === 4) return candidate;
    if (family === 6) return ipv6Network(candidate);
  }
  return 'unknown';
}
