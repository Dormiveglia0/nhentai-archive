import { BookOpen, Bot, CheckCheck, CircleHelp, Clock3, EyeOff } from "lucide-react";
import type { DictionarySummary } from "../../lib/api";

const items = [
  { key: "unconfigured", label: "未配置", icon: CircleHelp },
  { key: "configured", label: "已配置", icon: CheckCheck },
  { key: "review", label: "待复核", icon: Clock3 },
  { key: "ignored", label: "已忽略", icon: EyeOff },
  { key: "suggestions", label: "机器建议", icon: Bot },
] as const;

type Props = {
  summary: DictionarySummary | null;
  status: string;
  onStatus: (status: string) => void;
};

export function DictionarySummaryStrip({ summary, status, onStatus }: Props) {
  return (
    <div className="dictionary-index" role="group" aria-label="按词条状态筛选">
      <button type="button" aria-pressed={status === "all"} onClick={() => onStatus("all")}>
        <BookOpen size={16}/><span>全部词条</span>
      </button>
      {items.map(({ key, label, icon: Icon }) => {
        const value = key === "suggestions" ? "suggested" : key;
        const active = status === value;
        return (
          <button key={key} type="button" aria-pressed={active} onClick={() => onStatus(active ? "all" : value)}>
            <Icon size={16} /><span>{label}</span><strong>{summary ? summary[key].toLocaleString() : "—"}</strong>
          </button>
        );
      })}
    </div>
  );
}
