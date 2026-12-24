import { LockSimple, WarningCircle, WifiHigh } from "@phosphor-icons/react";
import type { SwatchServerStatus } from "@shared/swatches";
import { Button } from "@/components/ui";

export function ShareStatus({ status, network, busy, onChange }: { status: SwatchServerStatus | null; network: boolean; busy: boolean; onChange(value: boolean): void }) {
  const live = network && !!status?.running && status.network;
  const text = status?.error
    ? "Links are not working"
    : !network
      ? "Only this computer can open them"
      : live
        ? "People on your network can open them with a link"
        : "Starting to share…";
  const Icon = status?.error ? WarningCircle : network ? WifiHigh : LockSimple;
  return (
    <section aria-label="Sharing" className="flex flex-wrap items-center gap-2.5 rounded-[12px] border border-line bg-panel py-2 pl-3.5 pr-2">
      <Icon size={14} className={status?.error ? "text-danger-hi" : network ? "text-info" : "text-ok"} aria-hidden="true" />
      <span role="status" className="text-ui font-medium">
        {text}
      </span>
      <Button size="sm" loading={busy} disabled={!!status?.error && !network} onClick={() => onChange(!network)}>
        {network ? "Stop sharing" : "Share on my network"}
      </Button>
    </section>
  );
}
