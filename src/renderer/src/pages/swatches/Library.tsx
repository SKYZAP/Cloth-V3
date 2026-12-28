import { useMemo, useRef, useState, type ReactNode } from "react";
import clsx from "clsx";
import { ArrowUpRight, MagnifyingGlass, Plus, WarningCircle, X } from "@phosphor-icons/react";
import type { Swatch, SwatchServerStatus } from "@shared/swatches";
import { api, useAsync } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import { useWindowKey } from "@/lib/hooks";
import { recall, remember } from "@/lib/prefs";
import { useApp } from "@/lib/store";
import { Button, IconButton, Input, Segmented, Select } from "@/components/ui";
import { PageBody } from "@/components/Page";
import { SwatchesHeader } from "@/components/SwatchesHeader";
import { openSettings } from "@/lib/settings-place";
import { SwatchExamples } from "./Examples";
import { FORMAT, FORMAT_FILTERS, type FilterFormat, type SortOrder } from "./formats";
import { ShareStatus } from "./Share";

const VIEW = "cloth.swatches.view";
const NEW_DRAFT = "Make a swatch that shows ";
const COLS = "grid grid-cols-[minmax(0,2fr)_110px_minmax(0,1.2fr)_110px] items-center gap-4 px-4";

export function SwatchLibrary({
  items,
  visibleItems,
  loadError,
  status,
  network,
  networkBusy,
  search,
  formatFilter,
  sortOrder,
  compact,
  onSearch,
  onFilter,
  onSort,
  onNetworkChange,
  onOpen,
  onMake,
  onRetry,
  skeleton,
  pictures,
  rows,
}: {
  items: Swatch[] | null;
  visibleItems: Swatch[];
  loadError: string | null;
  status: SwatchServerStatus | null;
  network: boolean;
  networkBusy: boolean;
  search: string;
  formatFilter: FilterFormat;
  sortOrder: SortOrder;
  compact: boolean;
  onSearch(value: string): void;
  onFilter(value: FilterFormat): void;
  onSort(value: SortOrder): void;
  onNetworkChange(value: boolean): void;
  onOpen(swatch: Swatch): void;
  onMake(draft: string): void;
  onRetry(): void;
  skeleton: ReactNode;
  pictures: ReactNode;
  rows: ReactNode;
}) {
  const [view, setView] = useState<"list" | "pictures">(() => (recall(VIEW) === "pictures" ? "pictures" : "list"));
  const searchRef = useRef<HTMLInputElement>(null);
  const chats = useAsync(async () => Object.fromEntries((await api.chat.list()).map((c) => [c.id, c.title])), [], "swatches:chats");
  const formats = useMemo(() => new Set(items?.map((s) => s.format)), [items]);
  const narrowed = !!items && visibleItems.length !== items.length;
  useWindowKey((e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "f") return;
    if (document.querySelector('[role="alertdialog"], [role="dialog"]')) return;
    e.preventDefault();
    searchRef.current?.focus();
    searchRef.current?.select();
  });
  useWindowKey(
    (e) => {
      if (e.key !== "Escape" || !search || e.defaultPrevented || document.querySelector('[role="alertdialog"], [role="dialog"]')) return;
      e.preventDefault();
      e.stopPropagation();
      onSearch("");
    },
    [search, onSearch],
    true
  );

  return (
    <main className="flex h-full min-h-0 flex-col bg-bg">
      <SwatchesHeader
        page="swatches"
        count={items?.length ?? null}
        actions={
          <Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={() => onMake(NEW_DRAFT)}>
            Make a swatch
          </Button>
        }
      />
      <PageBody className="grid content-start gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-[220px]">
            <p className="text-ui font-medium">Swatches are pages Cloth makes for you: reports, charts and small tools.</p>
            <p className="text-caption text-dim">They open in any browser and update when you ask.</p>
          </div>
          <ShareStatus status={status} network={network} busy={networkBusy} onChange={onNetworkChange} />
        </div>

        {status?.error && (
          <div className="flex flex-wrap items-center gap-2 rounded-[12px] border border-danger-line bg-danger-soft px-3 py-2 text-caption text-danger-hi" role="alert">
            <WarningCircle size={15} aria-hidden="true" />
            <span className="min-w-0 flex-1">{status.error.replace(/ Pick another in Settings › Web and network\.$/, "")}</span>
            {!compact && (
              <Button size="sm" onClick={() => openSettings("swatchPort")}>
                Change the port
              </Button>
            )}
          </div>
        )}

        {loadError && items === null ? (
          <div className="grid min-h-56 place-items-center rounded-[12px] border border-line bg-panel p-6 text-center">
            <div>
              <WarningCircle size={22} className="mx-auto mb-3 text-danger-hi" aria-hidden="true" />
              <p className="text-body font-medium text-fg">Could not load swatches</p>
              <p className="mt-1 max-w-sm text-caption text-dim">{loadError}</p>
              <Button className="mt-4" onClick={onRetry}>
                Try again
              </Button>
            </div>
          </div>
        ) : items === null ? (
          skeleton
        ) : (
          items.length > 0 && (
            <section aria-label="Yours" className="grid gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="mr-auto text-ui font-semibold">Yours</h2>
                <div className="relative mobile:w-full">
                  <MagnifyingGlass size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
                  <Input
                    ref={searchRef}
                    id="swatch-search"
                    type="search"
                    autoComplete="off"
                    spellCheck={false}
                    aria-label="Search swatches"
                    placeholder="Search by title"
                    value={search}
                    onChange={(event) => onSearch(event.target.value)}
                    className={clsx("h-8 w-52 pl-8 mobile:w-full", search && "pr-8")}
                  />
                  {search && (
                    <IconButton aria-label="Clear search" title="Clear" className="absolute right-0.5 top-1/2 -translate-y-1/2" onClick={() => onSearch("")}>
                      <X size={13} />
                    </IconButton>
                  )}
                </div>
                {(formats.size > 1 || formatFilter !== "all") && (
                  <Select aria-label="Filter swatches by format" value={formatFilter} onChange={(event) => onFilter(event.target.value as FilterFormat)} className="w-32">
                    {FORMAT_FILTERS.filter(({ value }) => value === "all" || value === formatFilter || formats.has(value)).map(({ value, label }) => (
                      <option key={value} value={value}>
                        {value === "all" ? "All kinds" : label}
                      </option>
                    ))}
                  </Select>
                )}
                {!compact && (
                  <>
                    <Select aria-label="Sort swatches" value={sortOrder} onChange={(event) => onSort(event.target.value as SortOrder)} className="w-40">
                      <option value="updated">Recently updated</option>
                      <option value="name">Name</option>
                      <option value="created">Recently created</option>
                    </Select>
                    <Segmented
                      label="Show swatches as"
                      value={view}
                      onChange={(v) => {
                        remember(VIEW, v);
                        setView(v);
                      }}
                      items={[
                        { value: "list", label: "List" },
                        { value: "pictures", label: "Pictures" },
                      ]}
                    />
                  </>
                )}
              </div>
              {!visibleItems.length ? (
                <div className="grid justify-items-center gap-3 rounded-[12px] border border-dashed border-line-strong p-6 text-center">
                  <p className="text-ui text-muted">No swatches match.</p>
                  <Button
                    size="sm"
                    onClick={() => {
                      onSearch("");
                      onFilter("all");
                    }}
                  >
                    Clear filters
                  </Button>
                </div>
              ) : compact ? (
                rows
              ) : view === "pictures" ? (
                pictures
              ) : (
                <SwatchTable items={visibleItems} chats={chats.data ?? {}} known={!!chats.data} onOpen={onOpen} />
              )}
              {narrowed && visibleItems.length > 0 && (
                <p className="text-caption text-dim" aria-live="polite">
                  Showing {visibleItems.length} of {items.length}
                </p>
              )}
            </section>
          )
        )}

        {items !== null && <SwatchExamples onMake={onMake} />}
      </PageBody>
    </main>
  );
}

function SwatchTable({ items, chats, known, onOpen }: { items: Swatch[]; chats: Record<string, string>; known: boolean; onOpen(swatch: Swatch): void }) {
  return (
    <div aria-label="Swatches" className="overflow-hidden rounded-[12px] border border-line bg-panel">
      <div className={clsx(COLS, "border-b border-line py-2 text-caption text-dim")}>
        <span>Swatch</span>
        <span>Kind</span>
        <span>Made in</span>
        <span className="text-right">Updated</span>
      </div>
      {items.map((swatch) => {
        const chat = swatch.sessionId ? chats[swatch.sessionId] : undefined;
        return (
          <div key={swatch.id} className={clsx(COLS, "relative border-t border-line text-ui first-of-type:border-t-0 hover:bg-tint/[0.03]")}>
            <button
              type="button"
              aria-label={`Open ${swatch.title}, ${FORMAT[swatch.format].label.toLowerCase()}`}
              onClick={() => onOpen(swatch)}
              className="truncate py-3 text-left font-semibold outline-none after:absolute after:inset-0 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line"
            >
              {swatch.title}
            </button>
            <span className="text-muted">{FORMAT[swatch.format].label}</span>
            {chat ? (
              <button
                type="button"
                onClick={() => useApp.getState().openChatById(swatch.sessionId!)}
                className="relative z-[1] inline-flex min-w-0 max-w-full items-center gap-1 text-left text-muted underline-offset-2 hover:text-fg hover:underline"
              >
                <span className="truncate">{chat}</span>
                <ArrowUpRight size={12} className="shrink-0" aria-hidden="true" />
              </button>
            ) : (
              <span className="truncate text-dim">{!known ? "" : swatch.sessionId ? "A deleted chat" : "Outside a chat"}</span>
            )}
            <span className="text-right text-dim">{timeAgo(swatch.updatedAt)}</span>
          </div>
        );
      })}
    </div>
  );
}
