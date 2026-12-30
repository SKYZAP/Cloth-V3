import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
const SWATCH_COLLATOR = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
const COVER_CACHE_MAX = 64;
const coverCache = new Map<string, string | null>();
function cacheCover(key: string, val: string | null) {
  if (coverCache.has(key)) coverCache.delete(key);
  coverCache.set(key, val);
  if (coverCache.size > COVER_CACHE_MAX) {
    const oldest = coverCache.keys().next().value;
    if (oldest !== undefined) coverCache.delete(oldest);
  }
}
import {
  ArrowLeft,
  ArrowSquareOut,
  CaretRight,
  Copy,
  DotsThree,
  DownloadSimple,
  LinkSimple,
  PencilSimple,
  Trash,
} from "@phosphor-icons/react";
import type { Swatch, SwatchLink, SwatchServerStatus } from "@shared/swatches";
import { api, useEvent } from "@/lib/api";
import { useWindowKey } from "@/lib/hooks";
import { useCachedState } from "@/lib/cache";
import { attempt, useApp } from "@/lib/store";
import { bytes as formatBytes, timeAgo } from "@/lib/format";
import { isMobile, useSideBySide } from "@/lib/platform";
import { useSwatchNav } from "@/lib/swatchNav";
import { openSettings } from "@/lib/settings-place";
import {
  Badge,
  Button,
  IconButton,
  Input,
  Switch,
  confirmAction,
} from "@/components/ui";
import { SplitDetail, SplitRoot } from "@/components/SplitView";
import { MockupCanvas } from "@/components/MockupCanvas";
import { SwatchViewer } from "@/components/SwatchViewer";
import { startChat } from "@/lib/startChat";
import { SwatchLibrary } from "./swatches/Library";
import { FORMAT, type FilterFormat, type SortOrder } from "./swatches/formats";


const CHART_BARS = [34, 55, 43, 76, 58, 88, 67, 96, 73, 82];
const IMAGE_SWATCHES = [
  "bg-series-1",
  "bg-series-2",
  "bg-series-3",
  "bg-series-4",
  "bg-elev-2",
];

export function SwatchesPage() {
  const [items, setItems] = useCachedState<Swatch[] | null>("swatches:items", null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useCachedState<SwatchServerStatus | null>("swatches:status", null);
  const [network, setNetwork] = useCachedState<boolean>("swatches:network", false);
  const [networkBusy, setNetworkBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [formatFilter, setFormatFilter] = useState<FilterFormat>("all");
  const [sortOrder, setSortOrder] = useState<SortOrder>("updated");
  const [open, setOpen] = useState(() => !!useSwatchNav.getState().selected);
  const selected = useSwatchNav((state) => state.selected);
  const side = useSideBySide();

  const load = async () => {
    try {
      const [list, nextStatus, settings] = await Promise.all([
        api.swatches.list(),
        api.swatches.status(),
        api.settings.get(),
      ]);
      setItems(list);
      setStatus(nextStatus);
      setNetwork(settings.swatchNetwork);
      setLoadError(null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEvent("swatches", (event) => {
    if (event.type === "status") {
      setStatus(event.status);
      return;
    }
    void api.swatches
      .list()
      .then(setItems)
      .catch((error: unknown) =>
        setLoadError(error instanceof Error ? error.message : String(error)),
      );
  });

  const deferredSearch = useDeferredValue(search);
  const active = items?.find((swatch) => swatch.id === selected);
  const visibleItems = useMemo(() => {
    const query = deferredSearch.trim().toLocaleLowerCase();
    return [...(items ?? [])]
      .filter(
        (swatch) =>
          (formatFilter === "all" || swatch.format === formatFilter) &&
          (!query || swatch.title.toLocaleLowerCase().includes(query)),
      )
      .sort((a, b) => {
        if (sortOrder === "name") return SWATCH_COLLATOR.compare(a.title, b.title);
        if (sortOrder === "created") return b.createdAt - a.createdAt;
        return b.updatedAt - a.updatedAt;
      });
  }, [items, deferredSearch, formatFilter, sortOrder]);

  const setShared = async (enabled: boolean) => {
    if (networkBusy || enabled === network) return;
    setNetworkBusy(true);
    setNetwork(enabled);
    const updated = await attempt(() =>
      api.settings.update({ swatchNetwork: enabled }),
    );
    if (!updated) setNetwork(!enabled);
    setNetworkBusy(false);
  };

  const openSwatch = (swatch: Swatch) => {
    useSwatchNav.setState({ selected: swatch.id });
    setOpen(true);
  };

  const backToLibrary = () => {
    setOpen(false);
    useSwatchNav.setState({ selected: null });
  };

  const make = (draft: string) => void startChat({ draft });
  const compact = isMobile && !side;

  const library = (
    <SwatchLibrary
      items={items}
      visibleItems={visibleItems}
      loadError={loadError}
      status={status}
      network={network}
      networkBusy={networkBusy}
      search={search}
      formatFilter={formatFilter}
      sortOrder={sortOrder}
      compact={compact}
      onSearch={setSearch}
      onFilter={setFormatFilter}
      onSort={setSortOrder}
      onNetworkChange={(enabled) => void setShared(enabled)}
      onOpen={openSwatch}
      onMake={make}
      onRetry={() => void load()}
      skeleton={<SwatchSkeleton compact={compact} />}
      pictures={
        <div
          aria-label="Swatches"
          className="grid grid-cols-[repeat(auto-fill,minmax(max(280px,calc((100%-80px)/6)),1fr))] gap-4"
        >
          {visibleItems.map((swatch) => (
            <SwatchCard key={swatch.id} swatch={swatch} onOpen={() => openSwatch(swatch)} />
          ))}
        </div>
      }
      rows={
        <div className="space-y-2" aria-label="Swatches">
          {visibleItems.map((swatch) => (
            <SwatchRow key={swatch.id} swatch={swatch} onOpen={() => openSwatch(swatch)} />
          ))}
        </div>
      }
    />
  );

  if (side) {
    if (!open || !active) return library;
    return (
      <SwatchDetail
        swatch={active}
        network={network}
        networkBusy={networkBusy}
        status={status}
        onBack={backToLibrary}
        onNetworkChange={(enabled) => void setShared(enabled)}
      />
    );
  }

  return (
    <SplitRoot open={open && !!active} onBack={backToLibrary}>
      <div className="h-full min-w-0">{library}</div>
      <SplitDetail>
        {active && (
          <SwatchDetail
            swatch={active}
            network={network}
            networkBusy={networkBusy}
            status={status}
            onBack={backToLibrary}
            onNetworkChange={(enabled) => void setShared(enabled)}
          />
        )}
      </SplitDetail>
    </SplitRoot>
  );
}

function SwatchSkeleton({ compact }: { compact: boolean }) {
  if (compact) {
    return (
      <div className="space-y-2" aria-label="Loading swatches">
        {Array.from({ length: 4 }, (_, index) => (
          <div
            key={index}
            className="flex h-[74px] animate-pulse items-center gap-3 rounded-xl border border-line bg-panel p-3"
          >
            <div className="h-12 w-14 rounded-lg bg-elev-2" />
            <div className="flex-1 space-y-2">
              <div className="h-3 w-2/3 rounded bg-elev-2" />
              <div className="h-2.5 w-1/2 rounded bg-elev" />
            </div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div
      className="grid grid-cols-[repeat(auto-fill,minmax(max(280px,calc((100%-80px)/6)),1fr))] gap-4"
      aria-label="Loading swatches"
    >
      {Array.from({ length: 6 }, (_, index) => (
        <div
          key={index}
          className="animate-pulse overflow-hidden rounded-[14px] border border-line bg-panel"
        >
          <div className="h-[188px] bg-elev" />
          <div className="flex items-center gap-3 border-t border-line px-4 py-3">
            <div className="flex-1 space-y-2">
              <div className="h-3 w-2/3 rounded bg-elev-2" />
              <div className="h-2.5 w-1/2 rounded bg-elev" />
            </div>
            <div className="h-2.5 w-8 rounded bg-elev" />
          </div>
        </div>
      ))}
    </div>
  );
}

function SwatchCard({ swatch, onOpen }: { swatch: Swatch; onOpen(): void }) {
  const { label } = FORMAT[swatch.format];
  const size =
    swatch.format === "mockup"
      ? `${swatch.boards ?? 0} screens`
      : formatBytes(swatch.bytes);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open ${swatch.title}, ${label.toLowerCase()}`}
      className="group flex min-w-0 flex-col overflow-hidden rounded-[14px] border border-line bg-panel text-left outline-none transition-colors hover:border-line-strong focus-visible:ring-2 focus-visible:ring-crimson-line"
    >
      <SwatchArt swatch={swatch} />
      <span className="flex items-center gap-2 border-t border-line px-4 py-3">
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate text-ui font-semibold text-fg">
            {swatch.title}
          </span>
          <span className="truncate text-caption text-dim">
            {label}, {size}
          </span>
        </span>
        <span className="grid shrink-0 justify-items-end gap-0.5 text-caption tabular-nums">
          <span className="text-muted">v{swatch.version}</span>
          <span className="text-dim">{timeAgo(swatch.updatedAt)}</span>
        </span>
      </span>
    </button>
  );
}

function SwatchRow({ swatch, onOpen }: { swatch: Swatch; onOpen(): void }) {
  const { label, icon: FormatIcon } = FORMAT[swatch.format];
  const rowRef = useRef<HTMLButtonElement>(null);
  const image = useCover(swatch, rowRef);
  return (
    <button
      ref={rowRef}
      type="button"
      onClick={onOpen}
      aria-label={`Open ${swatch.title}, ${label.toLowerCase()}`}
      className="flex min-h-[76px] w-full min-w-0 items-center gap-3 overflow-hidden rounded-xl border border-line bg-panel p-2.5 text-left outline-offset-2 transition-colors hover:border-line-strong hover:bg-elev focus-visible:outline-2 focus-visible:outline-crimson active:bg-elev-2"
    >
      <span
        className={clsx(
          "grid h-12 w-14 shrink-0 place-items-center overflow-hidden rounded-lg border border-line-strong bg-gradient-to-br",
          FORMAT[swatch.format].cover,
        )}
      >
        {image ? (
          <img
            src={image}
            alt=""
            draggable={false}
            className="h-full w-full bg-white object-cover object-top"
          />
        ) : (
          <FormatIcon size={21} className="text-fg" aria-hidden="true" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-ui font-semibold text-fg">
          {swatch.title}
        </span>
        <span className="mt-1 block truncate text-caption text-dim">
          {label} · updated {timeAgo(swatch.updatedAt)}
        </span>
      </span>
      <Badge className="shrink-0 font-mono tabular-nums">
        v{swatch.version}
      </Badge>
      <CaretRight size={15} className="shrink-0 text-dim" aria-hidden="true" />
    </button>
  );
}

function useCover(swatch: Swatch, elRef: React.RefObject<Element | null>): string | null {
  const cacheKey = `${swatch.id}:${swatch.version}`;
  const [cover, setCover] = useState<string | null>(() => coverCache.get(cacheKey) ?? null);
  const [visible, setVisible] = useState(() => coverCache.has(cacheKey));

  useEffect(() => {
    if (coverCache.has(cacheKey)) {
      setCover(coverCache.get(cacheKey) ?? null);
      setVisible(true);
      return;
    }
    const el = elRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [cacheKey, elRef]);

  const load = (force = false) => {
    if (!force && coverCache.has(cacheKey)) {
      setCover(coverCache.get(cacheKey) ?? null);
      return;
    }
    void api.swatches.cover(swatch.id).then(
      (next) => {
        if (next) cacheCover(cacheKey, next);
        setCover(next);
      },
      () => setCover(null),
    );
  };

  useEffect(() => {
    if (visible) load();
  }, [cacheKey, visible]);

  useEvent("swatches", (event) => {
    if (!visible) return;
    if (event.type === "thumbs" && event.id === swatch.id) {
      coverCache.delete(cacheKey);
      load(true);
    } else if (event.type === "status" && !coverCache.get(cacheKey)) {
      load(true);
    }
  });
  return cover;
}

function SwatchArt({ swatch }: { swatch: Swatch }) {
  const { cover } = FORMAT[swatch.format];
  const artRef = useRef<HTMLSpanElement>(null);
  const image = useCover(swatch, artRef);
  return (
    <span
      ref={artRef}
      className={clsx(
        "relative block h-[188px] overflow-hidden bg-gradient-to-br",
        cover,
      )}
    >
      {image ? (
        <img
          src={image}
          alt=""
          draggable={false}
          className="absolute inset-0 h-full w-full bg-white object-cover object-top"
        />
      ) : (
        <SwatchPlaceholder swatch={swatch} />
      )}
    </span>
  );
}

function SwatchPlaceholder({ swatch }: { swatch: Swatch }) {
  return (
    <>
      {swatch.format === "html" && (
        <span
          className="absolute inset-x-4 bottom-3 flex h-12 items-end gap-1.5"
          aria-hidden="true"
        >
          {CHART_BARS.map((height, index) => (
            <i
              key={index}
              style={{ height: `${height}%` }}
              className="flex-1 rounded-t-sm bg-crimson/70"
            />
          ))}
        </span>
      )}
      {swatch.format === "markdown" && (
        <span
          className="absolute inset-x-1/4 top-5 bottom-0 rounded-t-md border border-[#d6d4cf] bg-[#e7e4df] p-3 shadow-lg shadow-black/20"
          aria-hidden="true"
        >
          <span className="mb-2 block h-2 w-3/4 rounded bg-[#57575a]" />
          <span className="mb-1.5 block h-1 w-full rounded bg-[#bbb9b5]" />
          <span className="mb-1.5 block h-1 w-4/5 rounded bg-[#c7c5c0]" />
          <span className="mb-1.5 block h-1 w-2/3 rounded bg-[#c7c5c0]" />
        </span>
      )}
      {swatch.format === "svg" && (
        <span
          className="absolute inset-x-3 bottom-3 flex gap-2"
          aria-hidden="true"
        >
          {IMAGE_SWATCHES.map((color) => (
            <i
              key={color}
              className={clsx(
                "h-8 flex-1 rounded-md border border-tint/20 shadow-sm",
                color,
              )}
            />
          ))}
        </span>
      )}
      {swatch.format === "mockup" && (
        <span
          className="absolute inset-x-0 bottom-[-1px] flex justify-center gap-1.5"
          aria-hidden="true"
        >
          {Array.from(
            { length: Math.min(Math.max(swatch.boards ?? 3, 2), 4) },
            (_, index) => (
              <i
                key={index}
                className={clsx(
                  "h-[76px] w-[22%] rounded-t-md border border-line-strong bg-bg/80 p-1.5 shadow-md",
                  index === 1 && "translate-y-[-5px]",
                )}
              >
                <i className="block h-1.5 w-2/3 rounded bg-crimson/80" />
                <i className="mt-2 block h-4 rounded-sm bg-elev-2" />
                <i className="mt-1 block h-5 rounded-sm bg-elev" />
              </i>
            ),
          )}
        </span>
      )}
    </>
  );
}

function SwatchDetail({
  swatch,
  network,
  networkBusy,
  status,
  onBack,
  onNetworkChange,
}: {
  swatch: Swatch;
  network: boolean;
  networkBusy: boolean;
  status: SwatchServerStatus | null;
  onBack(): void;
  onNetworkChange(value: boolean): void;
}) {
  const [links, setLinks] = useState<SwatchLink[]>([]);
  const [linksLoading, setLinksLoading] = useState(true);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [linkRevision, setLinkRevision] = useState(0);
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(swatch.title);
  const [moreOpen, setMoreOpen] = useState(false);
  const [viewVersion, setViewVersion] = useState<number | null>(null);
  const localLink = links.find((link) => link.kind === "local");
  const sharedLink = links.find((link) => link.kind !== "local");
  const copyLink = sharedLink ?? localLink;
  const preview = isMobile ? sharedLink : localLink;
  const { label, icon: FormatIcon } = FORMAT[swatch.format];

  useEffect(() => {
    let live = true;
    setLinksLoading(true);
    setLinkError(null);
    setQr(null);
    void api.swatches
      .links(swatch.id)
      .then(async (nextLinks) => {
        if (!live) return;
        setLinks(nextLinks);
        const networkLink = network
          ? nextLinks.find((link) => link.kind !== "local")
          : undefined;
        if (networkLink) {
          try {
            const { default: QRCode } = await import("qrcode");
            const data = await QRCode.toDataURL(networkLink.url, {
              margin: 1,
              width: 240,
              errorCorrectionLevel: "M",
              color: { dark: "#09090c", light: "#ffffff" },
            });
            if (live) setQr(data);
          } catch (error) {
            if (live)
              setLinkError(
                error instanceof Error ? error.message : String(error),
              );
          }
        }
        if (live) setLinksLoading(false);
      })
      .catch((error: unknown) => {
        if (!live) return;
        setLinkError(error instanceof Error ? error.message : String(error));
        setLinksLoading(false);
      });
    return () => {
      live = false;
    };
  }, [swatch.id, swatch.version, network, linkRevision]);

  const copy = (url: string) =>
    void attempt(() => navigator.clipboard.writeText(url), "Link copied");

  useWindowKey((e) => {
    if (e.key !== "Escape" || e.defaultPrevented || document.querySelector('[role="alertdialog"]')) return;
    e.preventDefault(); e.stopPropagation();
    if (editing) { setEditing(false); setDraftTitle(swatch.title); }
    else if (moreOpen) setMoreOpen(false);
    else onBack();
  }, [editing, moreOpen, onBack, swatch.title], true);

  const saveTitle = async () => {
    const title = draftTitle.trim();
    setEditing(false);
    if (!title) return setDraftTitle(swatch.title);
    if (title !== swatch.title) await attempt(() => api.swatches.rename(swatch.id, title));
  };

  const remove = async () => {
    const confirmed = await confirmAction(
      `Delete "${swatch.title}"? Its links stop working everywhere. This cannot be undone.`,
      {
        title: "Delete swatch?",
        danger: true,
        confirmLabel: "Delete",
      },
    );
    if (!confirmed) return;
    await attempt(() => api.swatches.remove(swatch.id));
    useSwatchNav.setState({ selected: null });
    onBack();
  };

  const newLink = async () => {
    const confirmed = await confirmAction(
      "Make a new link for this swatch? Links you shared before will stop working.",
      {
        title: "Make a new link?",
        confirmLabel: "Make new link",
      },
    );
    if (!confirmed) return;
    const nextLinks = await attempt(() => api.swatches.newLink(swatch.id));
    if (nextLinks) {
      setLinks(nextLinks);
      setLinkRevision((revision) => revision + 1);
    }
  };

  const saveAs = async () => {
    const saved = await attempt(() => api.swatches.saveAs(swatch.id, viewVersion ?? undefined));
    if (saved) useApp.getState().toast("Swatch saved", "ok");
  };

  return (
    <main className="flex h-full min-h-0 flex-col bg-bg">
      <header className="shrink-0 border-b border-line pb-3 pl-4 pr-4 mobile:pt-3 sm:pl-5 lg:pl-8">
        <div className="flex min-h-12 flex-wrap items-center gap-3 pr-[max(0px,calc(var(--window-controls)-16px))]">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md px-2 text-caption text-muted transition-colors hover:bg-elev hover:text-fg focus-visible:outline-2 focus-visible:outline-crimson"
          >
            <ArrowLeft size={15} aria-hidden="true" />
            Swatches
          </button>
          <span className="h-5 w-px bg-line" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            {editing ? (
              <Input
                autoFocus
                aria-label="Swatch name"
                value={draftTitle}
                onChange={(event) => setDraftTitle(event.target.value)}
                onBlur={() => void saveTitle()}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    event.currentTarget.blur();
                  }
                  if (event.key === "Escape") {
                    setDraftTitle(swatch.title);
                    setEditing(false);
                  }
                }}
                className="h-8 max-w-lg text-section font-semibold"
              />
            ) : (
              <h1 className="truncate text-section font-semibold tracking-tight text-fg">
                {swatch.title}
              </h1>
            )}
            <div className="mt-0.5 flex flex-wrap items-center gap-2">
              <p className="truncate text-caption text-dim">
                Updated {timeAgo(swatch.updatedAt)}
              </p>
              {viewVersion !== null && viewVersion !== swatch.version && (
                <Badge tone="info" pill>
                  Viewing v{viewVersion} of {swatch.version}
                </Badge>
              )}
            </div>
          </div>
          <div className="flex w-full items-center gap-2 sm:w-auto">
            {copyLink && (
              <Button
                size="sm"
                variant="outline"
                icon={<Copy size={13} />}
                onClick={() => copy(copyLink.url)}
              >
                Copy link
              </Button>
            )}
            {localLink && !isMobile && (
              <Button
                size="sm"
                icon={<ArrowSquareOut size={13} />}
                onClick={() => void api.app.openExternal(localLink.url)}
              >
                Open in browser
              </Button>
            )}
            <div
              className="relative"
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget))
                  setMoreOpen(false);
              }}
            >
              <IconButton
                title="More actions"
                aria-label="More actions"
                aria-expanded={moreOpen}
                onClick={() => setMoreOpen((value) => !value)}
                className="h-8 w-8 border border-line"
              >
                <DotsThree size={18} />
              </IconButton>
              {moreOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-10 z-20 min-w-44 rounded-lg border border-line-strong bg-panel p-1 shadow-xl shadow-black/40"
                >
                  <ActionMenuItem
                    icon={<PencilSimple size={14} />}
                    onClick={() => {
                      setMoreOpen(false);
                      setDraftTitle(swatch.title);
                      setEditing(true);
                    }}
                  >
                    Rename
                  </ActionMenuItem>
                  {!isMobile && (
                    <ActionMenuItem
                      icon={<DownloadSimple size={14} />}
                      onClick={() => {
                        setMoreOpen(false);
                        void saveAs();
                      }}
                    >
                      Save as a file
                    </ActionMenuItem>
                  )}
                  <ActionMenuItem
                    icon={<LinkSimple size={14} />}
                    onClick={() => {
                      setMoreOpen(false);
                      void newLink();
                    }}
                  >
                    Make a new link
                  </ActionMenuItem>
                  <div className="my-1 border-t border-line" />
                  <ActionMenuItem
                    icon={<Trash size={14} />}
                    danger
                    onClick={() => {
                      setMoreOpen(false);
                      void remove();
                    }}
                  >
                    Delete swatch
                  </ActionMenuItem>
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-caption text-dim">
          <Badge>
            <FormatIcon size={12} aria-hidden="true" />
            {label}
          </Badge>
          <span>Version {swatch.version}</span>
          <span className="h-3 w-px bg-line" aria-hidden="true" />
          <span>
            {swatch.format === "mockup"
              ? `${swatch.boards ?? 0} screens`
              : formatBytes(swatch.bytes)}
          </span>
          <span className="h-3 w-px bg-line" aria-hidden="true" />
          <span>Latest version</span>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5 lg:px-8">
        <div className="grid min-h-full grid-cols-1 items-start gap-4 lg:h-full lg:grid-cols-[270px_minmax(0,1fr)] lg:items-stretch">
          <aside className="space-y-3 lg:overflow-y-auto">
            <section className="overflow-hidden rounded-xl border border-line bg-panel">
              <div className="flex items-center justify-between gap-2 border-b border-line px-3.5 py-3">
                <h2 className="text-ui font-semibold text-fg">
                  Share this swatch
                </h2>
                <Badge tone="dim">Private link</Badge>
              </div>
              <div className="space-y-3 p-3.5">
                {linksLoading ? (
                  <p className="text-caption text-dim">Loading links…</p>
                ) : linkError && links.length === 0 ? (
                  <p className="text-caption text-danger-hi" role="alert">
                    {linkError}
                  </p>
                ) : links.length ? (
                  links.map((link) => (
                    <ShareLinkRow
                      key={link.url}
                      link={link}
                      onCopy={() => copy(link.url)}
                    />
                  ))
                ) : (
                  <p className="text-caption text-dim">
                    No links are available yet.
                  </p>
                )}
                <div className="border-t border-line pt-3">
                  <div className="flex items-center gap-2">
                    <span
                      className={clsx(
                        "h-2 w-2 shrink-0 rounded-full",
                        network && status?.running && status.network
                          ? "bg-ok"
                          : "bg-dim",
                      )}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-caption font-medium text-fg">
                        Network sharing {network ? "on" : "off"}
                      </span>
                      <span className="mt-0.5 block text-micro text-dim">
                        {network
                          ? "Available on this network"
                          : "Links work on this computer only"}
                      </span>
                    </span>
                    <Switch
                      checked={network}
                      disabled={networkBusy}
                      onChange={onNetworkChange}
                      ariaLabel="Share swatches on your network"
                    />
                  </div>
                </div>
                {network && sharedLink && qr && (
                  <div className="flex items-center gap-3 rounded-lg bg-elev p-2.5">
                    <img
                      src={qr}
                      alt={`QR code for the ${sharedLink.label} link`}
                      className="h-14 w-14 rounded bg-white p-1"
                    />
                    <span className="text-caption leading-relaxed text-muted">
                      <strong className="mb-0.5 block font-medium text-fg">
                        Open on a phone
                      </strong>
                      Scan while connected to the same network.
                    </span>
                  </div>
                )}
                {network && status?.error && (
                  <div className="flex flex-wrap items-center gap-2 text-caption text-danger-hi" role="alert">
                    <span className="min-w-0 flex-1">
                      {status.error.replace(/ Pick another in Settings › Web and network\.$/, "")}
                    </span>
                    {!isMobile && (
                      <Button size="sm" onClick={() => openSettings("swatchPort")}>
                        Change the port
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </section>

            <section className="overflow-hidden rounded-xl border border-line bg-panel">
              <div className="border-b border-line px-3.5 py-3">
                <h2 className="text-ui font-semibold text-fg">Details</h2>
              </div>
              <dl className="divide-y divide-line px-3.5">
                <DetailRow label="Format" value={label} />
                <DetailRow
                  label="Created"
                  value={new Date(swatch.createdAt).toLocaleDateString()}
                />
                <DetailRow label="Versions" value={`${swatch.version} saved`} />
              </dl>
            </section>
          </aside>

          {swatch.format === "mockup" && preview ? (
            <section
              className="flex h-[80vh] min-h-[480px] flex-col overflow-hidden rounded-xl border border-line bg-bg lg:h-full"
              aria-label="Mockup preview"
            >
              <MockupCanvas
                swatch={swatch}
                base={preview.url}
                compact={isMobile}
              />
            </section>
          ) : (
            <PreviewPanel
              swatch={swatch}
              preview={preview}
              isMobile={isMobile}
              onVersionChange={setViewVersion}
            />
          )}
        </div>
      </div>
    </main>
  );
}

function ShareLinkRow({ link, onCopy }: { link: SwatchLink; onCopy(): void }) {
  return (
    <div className="min-w-0">
      <div className="mb-1.5 text-caption text-dim">{link.label}</div>
      <div className="flex min-w-0 items-center rounded-md border border-line bg-bg pl-2.5">
        <code
          className="selectable min-w-0 flex-1 truncate py-2 font-mono text-micro text-muted"
          title={link.url}
        >
          {link.url}
        </code>
        <IconButton
          type="button"
          aria-label={`Copy the ${link.label} link`}
          title="Copy link"
          onClick={onCopy}
          className="h-9 w-9 shrink-0 border-l border-line rounded-none"
        >
          <Copy size={14} />
        </IconButton>
      </div>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 text-caption">
      <dt className="text-dim">{label}</dt>
      <dd className="truncate text-muted">{value}</dd>
    </div>
  );
}

function ActionMenuItem({
  icon,
  children,
  danger,
  onClick,
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
  danger?: boolean;
  onClick(): void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={clsx(
        "flex h-9 w-full items-center gap-2 rounded-md px-2.5 text-left text-caption transition-colors hover:bg-elev-2",
        danger ? "text-danger-hi" : "text-muted hover:text-fg",
      )}
    >
      {icon}
      {children}
    </button>
  );
}

function PreviewPanel({
  swatch,
  preview,
  isMobile,
  onVersionChange,
}: {
  swatch: Swatch;
  preview: SwatchLink | undefined;
  isMobile: boolean;
  onVersionChange?(v: number | null): void;
}) {
  return (
    <section
      className="flex h-[80vh] min-h-[480px] min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-panel lg:h-full"
      aria-label="Swatch preview"
    >
      <SwatchViewer
        swatch={swatch}
        preview={preview}
        isMobile={isMobile}
        navigateToChat
        onVersionChange={onVersionChange}
      />
    </section>
  );
}
