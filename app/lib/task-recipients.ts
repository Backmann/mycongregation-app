import type { TFunction } from "i18next";
import type {
  ElderTask,
  TaskRecipient,
  TaskRecipientInput,
  TaskPersonName,
} from "./api";

/**
 * Whom a task is for — one list of five kinds (R-12, 4 December 2026).
 *
 * The server resolves offices and groups into people from today's
 * assignments; the app only names them. Everything here is about saying it.
 */

/** A recipient as one key — the server's own («p:<card>», «r:<type>», «g:<group>»). */
export function inputKey(r: TaskRecipientInput): string {
  switch (r.kind) {
    case "publisher":
      return `p:${r.publisherId}`;
    case "responsibility":
      return `r:${r.responsibility}`;
    case "service_group":
      return `g:${r.serviceGroupId}`;
    default:
      return r.kind;
  }
}

/** What the form starts from: the task's recipients, or its old fields. */
export function recipientsOfTask(task: ElderTask | null): TaskRecipientInput[] {
  if (!task) return [];
  if (task.recipients) {
    return task.recipients.map((r) => ({
      kind: r.kind,
      ...(r.kind === "publisher" ? { publisherId: r.publisher?.id } : {}),
      ...(r.kind === "responsibility" ? { responsibility: r.responsibility } : {}),
      ...(r.kind === "service_group" ? { serviceGroupId: r.serviceGroupId } : {}),
    }));
  }
  // A server from before 4 December 2026.
  if (task.assigneeKind === "service_committee") return [{ kind: "service_committee" }];
  if (task.assigneeKind === "body_of_elders") return [{ kind: "body_of_elders" }];
  const named = task.assignees?.length
    ? task.assignees.map((p) => p.id)
    : task.assigneePublisherId
      ? [task.assigneePublisherId]
      : [];
  return named.map((publisherId) => ({ kind: "publisher", publisherId }));
}

/** The same recipients, whatever their order — for «is anything unsaved». */
export function sameRecipients(a: TaskRecipientInput[], b: TaskRecipientInput[]): boolean {
  const k = (list: TaskRecipientInput[]) => list.map(inputKey).sort().join("|");
  return k(a) === k(b);
}

/** «Лаптев Б.» — the short form a list of people reads best in. */
export function shortName(p: TaskPersonName | undefined | null): string {
  if (!p) return "";
  const last = (p.lastName ?? "").trim();
  const first = (p.firstName ?? "").trim();
  if (!last) return first;
  return first ? `${last} ${first.slice(0, 1)}.` : last;
}

/** What a recipient is called: the office, the group, the body, the brother. */
export function recipientTitle(
  r: Pick<TaskRecipient, "kind" | "publisher" | "responsibility" | "name">,
  t: TFunction,
  nameOf?: (id: string) => string | null | undefined,
): string {
  switch (r.kind) {
    case "publisher":
      return (
        (r.publisher?.lastName || r.publisher?.firstName
          ? [r.publisher?.lastName, r.publisher?.firstName].filter(Boolean).join(" ")
          : r.publisher?.id && nameOf?.(r.publisher.id)) || ""
      );
    case "responsibility":
      return t(`responsibilities.types.${r.responsibility}`, {
        defaultValue: r.responsibility ?? "",
      });
    case "service_group":
      return r.name ?? t("tasks.recipients.groupGone");
    case "service_committee":
      return t("tasks.assignee.serviceCommittee");
    case "body_of_elders":
      return t("tasks.assignee.bodyOfElders");
  }
}

/** «Ответственный за счета: Лаптев Б.» — whom it is, and who that is now. */
export function recipientLine(r: TaskRecipient, t: TFunction): string {
  const title = recipientTitle(r, t);
  if (r.kind === "publisher") return title;
  if (r.kind === "service_committee" || r.kind === "body_of_elders") return title;
  if (r.vacant) return `${title}: ${t("tasks.recipients.vacantShort")}`;
  const who = (r.members ?? []).map(shortName).filter(Boolean).join(", ");
  return who ? `${title}: ${who}` : title;
}

/**
 * The list row's «кому», said the way a person would say it: every recipient
 * named, offices with whoever holds them now, and how it counts as done when
 * there are several.
 */
export function whoLine(task: ElderTask, t: TFunction): string {
  const list = task.recipients ?? [];
  if (list.length === 0) return "";
  const names = list.map((r) => recipientLine(r, t)).join(", ");
  if (list.length < 2) return names;
  const rule =
    task.completion === "each" ? t("tasks.completion.eachShort") : t("tasks.completion.anyShort");
  return `${names} · ${rule}`;
}
