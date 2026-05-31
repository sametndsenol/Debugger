import { networkInterfaces, type NetworkInterfaceInfo } from "node:os";

export type LanIp = {
  address: string;
  iface: string;
  isPreferred: boolean;
};

const PREFERRED_PREFIXES = ["192.168.", "10.", "172."];

/**
 * Picks the most useful LAN IPv4 address. Prefers RFC1918 private ranges over
 * Hyper-V / Docker / VMware adapters (which usually live on 169.254.* or
 * unusual interfaces like 'vEthernet').
 */
export function detectLanIps(): LanIp[] {
  const interfaces = networkInterfaces();
  const candidates: LanIp[] = [];
  for (const [iface, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    for (const addr of addrs as NetworkInterfaceInfo[]) {
      if (addr.family !== "IPv4") continue;
      if (addr.internal) continue;
      if (addr.address.startsWith("169.254.")) continue;
      const isVirtual = /(?:vEthernet|VirtualBox|VMware|Hyper-V|WSL|docker|TAP-)/i.test(iface);
      candidates.push({
        address: addr.address,
        iface,
        isPreferred: !isVirtual && PREFERRED_PREFIXES.some((p) => addr.address.startsWith(p))
      });
    }
  }
  candidates.sort((a, b) => Number(b.isPreferred) - Number(a.isPreferred));
  return candidates;
}

export function pickPrimaryLanIp(): LanIp | null {
  const list = detectLanIps();
  if (list.length === 0) return null;
  return list[0]!;
}
