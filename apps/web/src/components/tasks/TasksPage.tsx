import { confirmAction } from "../folio/ui/confirmAction";
import { AlertCircle, RefreshCw, Trash2, X } from "lucide-react";
import { useRef, useState } from "react";

import { SlidingIndicator, FadeIn, transitionTabs } from "../../lib/motion";
import { FolioSearchField } from "../folio/ui/FolioPrimitives";
import { STATUS_TABS } from "../../lib/jobs";
import { TaskInspector } from "./TaskInspector";
import { TaskList, type TaskGrouping } from "./TaskList";
import { useTasksState } from "./useTasksState";
import { useNativeDialog } from "../../lib/useNativeDialog";
import "./TasksPage.css";

export function TasksPage({ blurCovers }: { blurCovers: boolean }) {
  const tasks = useTasksState();
  const [grouping, setGrouping] = useState<TaskGrouping>("date");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [inspectorId, setInspectorId] = useState<number | null>(null);
  const inspectorOpen = inspectorId !== null && tasks.focus?.id === inspectorId;
  const dismiss = useNativeDialog(dialogRef, () => setInspectorId(null), inspectorOpen);

  function focusJob(id: number) {
    tasks.focusJob(id);
    setInspectorId(id);
  }

  const inspector = <TaskInspector
    job={tasks.focus} blurCovers={blurCovers} logs={tasks.logs} logsLoading={tasks.logsLoading}
    retryingId={tasks.retryingId} actingId={tasks.actingId}
    onRetry={(id) => void tasks.retryJob(id)} onPause={(id) => void tasks.pauseJob(id)}
    onResume={(id) => void tasks.resumeJob(id)} onCancel={(id) => void tasks.cancelJob(id)} onDelete={(id) => void tasks.deleteJob(id)}
  />;

  async function clearFinished() {
    if (!tasks.finishedCount) return;
    if (!await confirmAction(`确定清空 ${tasks.finishedCount} 条已结束任务记录吗？此操作不可撤销。`, "清空记录")) return;
    void tasks.clearFinished();
  }

  return (
    <section className="folio-page-body folio-tasks-page">
      {tasks.error ? <FadeIn key={tasks.error} className="folio-tasks-message is-error" role="alert" y={6}><AlertCircle size={15} /><p>{tasks.error}</p></FadeIn> : null}
      {tasks.notice ? <FadeIn key={tasks.notice} className="folio-tasks-message" role="status" y={6}><span aria-hidden="true" /><p>{tasks.notice}</p></FadeIn> : null}

      <section className="folio-tasks-toolbar">
        <header className="task-desk">
          <h2>任务记录 <small>{tasks.visibleJobs.length}</small></h2>
          <div role="group" aria-label="任务分组">
            {(["date", "type", "progress"] as const).map((value, index) =>
              <button type="button" key={value} aria-pressed={grouping === value} onClick={() => setGrouping(value)}>
                {["时间线", "按类型", "按进度"][index]}
              </button>)}
          </div>
          <button type="button" aria-pressed={tasks.todayOnly} onClick={() => tasks.setTodayOnly(!tasks.todayOnly)}>
            仅看今日更新 <b>{tasks.summary.today}</b>
          </button>
        </header>
        <FolioSearchField value={tasks.query} onChange={tasks.setQuery} placeholder="搜索任务、编号或错误" />
        <div className="folio-tasks-toolbar-actions">
          <button type="button" onClick={() => void tasks.refresh()} disabled={tasks.refreshing} aria-busy={tasks.refreshing}><RefreshCw size={15} className={tasks.refreshing ? "spin" : ""} />刷新</button>
          <button className="is-danger" type="button" onClick={clearFinished} disabled={!tasks.finishedCount}><Trash2 size={15} />清空已结束{tasks.finishedCount ? ` (${tasks.finishedCount})` : ""}</button>
        </div>
      </section>

      <FadeIn className="folio-tasks-layout" y={8}>
        <div className="folio-tasks-tabs" role="group" aria-label="任务状态筛选">
          {STATUS_TABS.map((tab) => (
            <button key={tab.key} type="button" aria-pressed={tasks.statusFilter === tab.key} className={tasks.statusFilter === tab.key ? "is-active" : ""} onClick={() => transitionTabs(STATUS_TABS.map(item => item.key), tasks.statusFilter, tab.key, tasks.setStatusFilter, "tasks")}>
              {tasks.statusFilter === tab.key ? <SlidingIndicator className="folio-tasks-tab-active" layoutId="folio-formal-task-tab" /> : null}
              <span>{tab.label}</span><small>{tab.key === "all" ? tasks.summary.total : tasks.summary[tab.key]}</small>
            </button>
          ))}
        </div>
        <section className="folio-tasks-main" aria-label="任务列表">
          <TaskList
            grouping={grouping}
            jobs={tasks.visibleJobs}
            focusId={inspectorOpen ? inspectorId : null}
            loading={tasks.loading}
            blurCovers={blurCovers}
            emptyLabel={tasks.jobs.length ? "没有符合筛选条件的任务。" : "导入或导出作品后，可在这里查看进度。"}
            retryingId={tasks.retryingId}
            actingId={tasks.actingId}
            onFocus={focusJob}
            onRetry={(id) => void tasks.retryJob(id)}
            onPause={(id) => void tasks.pauseJob(id)}
            onResume={(id) => void tasks.resumeJob(id)}
            onCancel={(id) => void tasks.cancelJob(id)}
            onDelete={(id) => void tasks.deleteJob(id)}
          />
          {!tasks.loading && !tasks.visibleJobs.length && (tasks.query || tasks.statusFilter !== "all" || tasks.todayOnly) && (
            <button type="button" className="task-clear-filter" onClick={() => {
              tasks.setTodayOnly(false);
              tasks.setQuery("");
              tasks.setStatusFilter("all");
            }}>清除筛选</button>
          )}
        </section>
      </FadeIn>
      {inspectorOpen ? <dialog ref={dialogRef} className="folio-tasks-dialog" aria-label="任务详情">
        <header><span>任务详情</span><button type="button" aria-label="关闭任务详情" onClick={dismiss}><X size={18} /></button></header>
        {inspector}
      </dialog> : null}
    </section>
  );
}
