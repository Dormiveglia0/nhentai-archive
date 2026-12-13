import { ArrowUpRight, Bell, Folder, RefreshCw, Workflow } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api, type Job, type MediaLibrary } from "../../lib/api";
import { jobTypeLabel, statusLabel } from "../../lib/jobs";
import { usePointerKinetic } from "../../lib/motion";
import { NumberTicker } from "../effects/NumberTicker";
import { useSubscriptionUpdates } from "../subscriptions/useSubscriptionUpdates";

function ActivityTile({
  href,
  label,
  hasIssue = false,
  hasPulse = false,
  children,
}: {
  href: string;
  label: string;
  hasIssue?: boolean;
  hasPulse?: boolean;
  children: ReactNode;
}) {
  const kinetic = usePointerKinetic<HTMLAnchorElement>({ spotlightOnly: true });
  return (
    <a
      ref={kinetic.ref}
      onPointerMove={kinetic.onPointerMove}
      onPointerLeave={kinetic.onPointerLeave}
      className={
        "folio-home-activity-link atelier-kinetic atelier-spotlight" +
        (hasIssue ? " has-issue" : "") +
        (hasPulse ? " has-pulse" : "")
      }
      href={href}
      aria-label={label}
    >
      {children}
    </a>
  );
}

export function HomeActivity() {
  const { updates, error: updatesError } = useSubscriptionUpdates(1, true);
  const [libraries, setLibraries] = useState<MediaLibrary[] | null>(null);
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let stopped = false,
      timer = 0;
    async function load() {
      if (document.hidden || document.querySelector<HTMLElement>(".app-route-archive")?.inert) {
        if (!stopped) timer = window.setTimeout(load, 15000);
        return;
      }
      const results = await Promise.allSettled([api.mediaLibraries(), api.jobs()]);
      if (stopped) return;
      if (results[0].status === "fulfilled") setLibraries(results[0].value.result);
      if (results[1].status === "fulfilled") {
        setJobs(
          results[1].value.result.filter((job) =>
            ["running", "queued", "paused", "cancelling", "failed"].includes(job.status),
          ),
        );
      }
      setError(results.some((result) => result.status === "rejected") ? "部分活动读取失败" : "");
      timer = window.setTimeout(load, 15000);
    }
    void load();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [revision]);

  const issues =
    libraries?.filter(
      (library) =>
        library.enabled &&
        (library.health === "offline" || library.health === "partial" || library.error_count > 0 || library.missing_count > 0),
    ) ?? [];
  const enabledLibraries = libraries ? libraries.filter((library) => library.enabled).length : null;

  return (
    <div className="folio-home-activity">
      <ActivityTile
        href="#discover?view=updates"
        label="订阅更新"
        hasPulse={Boolean(updates && updates.unread_count > 0)}
      >
        <span className="atelier-activity-icon" aria-hidden="true">
          <Bell size={17} />
        </span>
        <span>
          订阅更新
          <strong>{updates ? <NumberTicker value={updates.unread_count} /> : "…"}</strong>
        </span>
        <small>{updates?.unread_count ? "有未读新作品" : updates ? "没有未读更新" : "正在读取…"}</small>
        <ArrowUpRight size={14} />
      </ActivityTile>

      <ActivityTile href="#files" label="媒体库状态" hasIssue={issues.length > 0}>
        <span className="atelier-activity-icon" aria-hidden="true">
          <Folder size={17} />
        </span>
        <span>
          媒体库
          <strong>{enabledLibraries !== null ? <NumberTicker value={enabledLibraries} /> : "…"}</strong>
        </span>
        <small>{issues.length ? issues.length + " 个库需要检查" : libraries ? enabledLibraries ? "目录与扫描正常" : "添加目录" : "正在读取…"}</small>
        <ArrowUpRight size={14} />
      </ActivityTile>

      <ActivityTile
        href="#tasks"
        label="任务状态"
        hasPulse={Boolean(jobs && jobs.length > 0)}
        hasIssue={Boolean(jobs?.some((job) => job.status === "failed"))}
      >
        <span className="atelier-activity-icon" aria-hidden="true">
          <Workflow size={17} />
        </span>
        <span>
          队列
          <strong>{jobs ? <NumberTicker value={jobs.length} /> : "…"}</strong>
        </span>
        <small>
          {jobs?.length ? jobTypeLabel(jobs[0].type) + " · " + statusLabel(jobs[0].status) : jobs ? "队列空闲" : "正在读取…"}
        </small>
        <ArrowUpRight size={14} />
      </ActivityTile>

      {error || updatesError ? (
        <div className="folio-home-feedback" role="alert">
          <span>{error || updatesError}</span>
          <button type="button" aria-label="刷新首页活动" onClick={() => setRevision((value) => value + 1)}>
            <RefreshCw size={15} />
          </button>
        </div>
      ) : null}
    </div>
  );
}
