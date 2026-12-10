import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { Duty, memorialApi, MemorialItem, Publisher, SpecialEvent } from '../lib/api';
import { CollapsibleMeetingBlock } from './CollapsibleMeetingBlock';
import { PublisherSelector } from './PublisherSelector';
import { Sheet } from './Sheet';
import { SongRow } from './MemorialMeetingBlock';
import { useAllPublishers } from '../lib/useAllPublishers';
import { memorialKey, useMemorialSheet } from '../lib/useMemorialSheet';
import { buildMemorialPdfHtml, MemorialPdfPlace } from '../lib/memorialPdf';
import { exportHtmlAsPdf, openPrintWindow } from '../lib/pdf';
import { dutyLabel } from './DutiesSection';
import { MEMORIAL_GENDER, MEMORIAL_NOT_BAPTIZED } from '../lib/memorial-people';
import { langName, lineTimes, programmeEnd, SPECIAL_PART, SPECIAL_SONG_PARTS } from '../lib/special-meeting';
import { extractErrorMessage } from '../lib/api';
import { useUndo } from '../lib/undo';
import { usePermissions } from '../lib/permissions';
import { useMayOpen } from '../lib/useMayOpen';
import { router } from 'expo-router';
import { formatDateISO, startOfWeekMonday } from '../lib/dates';

/** The colour of a special meeting everywhere: the mockup's indigo. */
export const SPECIAL_ACCENT = '#4338ca';

/**
 * A branch visit's special meeting (special-events R-12, 10 December 2026):
 * its programme with the hour of every line, its duties and its cleaning.
 *
 * The sheet is the Memorial's — one machinery for both — but the meeting is
 * read differently: each line runs for its own minutes, so the times follow
 * from the lengths, and a talk of 30 minutes instead of 45 moves everything
 * after it. Those who write the weekend meeting write it (the body
 * coordinator, his assistant, the administrator); the congregation sees it
 * once it is published.
 */
export function SpecialMeetingBlock({
  event,
  canEdit,
  hiddenCount = 0,
  duties,
  publishersById,
  bare = false,
}: {
  event: SpecialEvent;
  canEdit: boolean;
  /** Assignments entered for the meeting it stands in for. */
  hiddenCount?: number;
  /** The meeting's duties, as the screen already has them. */
  duties: Duty[];
  publishersById?: Map<string, Publisher>;
  /** The feed's reading: no header of its own, the row above is it. */
  bare?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const undo = useUndo();
  const { data, isLoading } = useMemorialSheet(event.id);
  const { data: publishers } = useAllPublishers();
  const [adding, setAdding] = useState(false);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: memorialKey(event.id) });
    void qc.invalidateQueries({ queryKey: ['special-events'] });
  };
  const updateM = useMutation({
    mutationFn: (v: { lineId: string; input: Parameters<typeof memorialApi.updateLine>[1] }) =>
      memorialApi.updateLine(v.lineId, v.input),
    onSuccess: invalidate,
  });
  const themeM = useMutation({
    mutationFn: (theme: string | null) => memorialApi.setTheme(event.id, theme, null),
    onSuccess: invalidate,
  });
  const publishM = useMutation({
    mutationFn: () => memorialApi.publish(event.id),
    onSuccess: invalidate,
  });
  const prepareM = useMutation({
    mutationFn: () => memorialApi.prepare(event.id),
    onSuccess: invalidate,
  });
  const removeM = useMutation({
    mutationFn: (line: MemorialItem) => memorialApi.removeLine(line.id),
    onSuccess: (_r, line) => {
      invalidate();
      undo({
        message: t('specialMeeting.lineRemoved', { label: line.label }),
        undo: async () => {
          await memorialApi.restoreLine(line.id);
          invalidate();
        },
      });
    },
  });

  const programme = (data?.items ?? []).filter((i) => i.section === 'programme');
  const start = data?.event.time ?? event.time ?? null;
  const times = lineTimes(programme, start);
  const end = programmeEnd(programme, start);
  const canWrite = canEdit && (data?.editable ?? false);
  const published = !!data?.event.publishedAt;
  const lang = langName(data?.event.translateTo ?? event.translateTo, t);
  const mine = duties.filter((d) => d.eventType === 'special');
  const perms = usePermissions();
  const mayOpen = useMayOpen();
  const mayFillDuties = perms.canEditDuties && !!data?.editable && mayOpen('/publishers/duties-meeting');

  const nameOf = (line: MemorialItem): string | null =>
    line.personText ??
    (line.publisherId
      ? (publishersById?.get(line.publisherId)?.displayName ??
        publishers?.data.find((p) => p.id === line.publisherId)?.displayName ??
        null)
      : null);
  const personOf = (id: string | null) =>
    id
      ? (publishersById?.get(id)?.displayName ?? publishers?.data.find((p) => p.id === id)?.displayName ?? null)
      : null;
  const filled = programme.filter((l) =>
    SPECIAL_SONG_PARTS.has(l.partKey ?? '') ? l.songNumber !== null : !!(l.publisherId || l.personText),
  ).length;

  const print = async () => {
    const win = openPrintWindow();
    try {
      const places: MemorialPdfPlace[] = [];
      for (const d of mine) {
        const label = dutyLabel(d, t);
        const last = places[places.length - 1];
        const name = personOf(d.publisherId);
        if (last && last.label === label) last.names.push(name);
        else places.push({ label, names: [name], note: d.notes ?? null });
      }
      const html = buildMemorialPdfHtml({
        congregationName: '',
        dateLabel: new Date(`${event.date}T00:00:00`).toLocaleDateString(i18n.language, {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        }),
        time: start && end ? `${start}–${end}` : start,
        address: event.address ?? null,
        theme: data?.event.theme ?? null,
        programme: programme.map((l) => {
          const at = times.get(l.id);
          const label =
            l.partKey === SPECIAL_PART.INTERPRETER && lang ? `${l.label} · ${t('specialMeeting.into', { lang })}` : l.label;
          return {
            label: at ? `${at.start} · ${label}` : label,
            name: nameOf(l),
            songNumber: l.songNumber,
            note: l.note,
          };
        }),
        duties: places,
        printedOn: new Date().toLocaleDateString(i18n.language, { day: 'numeric', month: 'long', year: 'numeric' }),
        labels: {
          title: t('specialMeeting.title'),
          programme: t('memorial.sections.programme'),
          duties: t('memorial.sections.duty'),
          theme: t('specialMeeting.theme'),
          song: t('memorial.songWord'),
          unassigned: t('duties.unassigned'),
          printed: t('attendance.printedOn'),
        },
      });
      await exportHtmlAsPdf(html, { fileName: t('specialMeeting.title'), preopenedWindow: win });
    } catch {
      win?.close();
    }
  };

  const preparing = !!data?.preparing;
  const failed = updateM.error ?? removeM.error ?? publishM.error ?? themeM.error;
  const body = isLoading ? (
    <ActivityIndicator style={{ marginVertical: 16 }} />
  ) : preparing ? (
    <Text style={styles.preparing}>{t('specialMeeting.preparing')}</Text>
  ) : (
    <View style={styles.body}>
      {/* Draft or published is the writers' to know; the congregation
          simply reads the programme. */}
      {data?.editable && canEdit ? (
        <View style={published ? styles.statePub : styles.stateDraft}>
          <Ionicons
            name={published ? 'checkmark-circle' : 'create-outline'}
            size={14}
            color={published ? '#15803d' : '#b45309'}
          />
          <Text style={published ? styles.statePubText : styles.stateDraftText}>
            {t(published ? 'specialMeeting.published' : 'specialMeeting.draft')}
          </Text>
          {canWrite && !published && programme.length > 0 && bare ? (
            <Pressable
              onPress={() => publishM.mutate()}
              disabled={publishM.isPending}
              style={({ pressed }) => [styles.publishBtn, pressed && { opacity: 0.7 }]}
              accessibilityRole="button"
            >
              {publishM.isPending ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <Text style={styles.publishText}>{t('specialMeeting.publish')}</Text>
              )}
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <TextRow
        label={t('specialMeeting.theme')}
        value={data?.event.theme ?? null}
        canWrite={canWrite}
        placeholder={t('specialMeeting.themePlaceholder')}
        emptyText={canWrite ? t('specialMeeting.themeAdd') : undefined}
        onSave={(theme) => themeM.mutate(theme)}
      />

      {programme.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>{t('specialMeeting.empty')}</Text>
          {canWrite ? (
            <Pressable style={styles.prepareBtn} disabled={prepareM.isPending} onPress={() => prepareM.mutate()}>
              {prepareM.isPending ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.prepareBtnText}>{t('specialMeeting.prepare')}</Text>
              )}
            </Pressable>
          ) : null}
        </View>
      ) : (
        programme.map((line) => (
          <Line
            key={line.id}
            line={line}
            at={times.get(line.id) ?? null}
            canWrite={canWrite}
            name={nameOf(line)}
            date={event.date}
            lang={lang}
            onChange={(input) => updateM.mutate({ lineId: line.id, input })}
            onRemove={() => removeM.mutate(line)}
          />
        ))
      )}

      {canWrite && programme.length > 0 ? (
        <Pressable
          onPress={() => setAdding(true)}
          style={({ pressed }) => [styles.addLine, pressed && { opacity: 0.6 }]}
          accessibilityRole="button"
        >
          <Ionicons name="add-circle-outline" size={16} color={SPECIAL_ACCENT} />
          <Text style={styles.addLineText}>{t('specialMeeting.addLine')}</Text>
        </Pressable>
      ) : null}
      {canWrite && programme.length > 0 ? (
        <Text style={styles.hint}>{t('specialMeeting.linesHint')}</Text>
      ) : null}

      {/* The duties of the meeting — and, for whoever fills them, the way
          to its sheet: from here it was not to be found (review, 10 Dec). */}
      {mine.length > 0 || mayFillDuties ? (
        <View style={styles.duties}>
          <Text style={styles.sectionLabel}>{t('specialMeeting.duties')}</Text>
          {mine.length === 0 ? <Text style={styles.dutyNobody}>{t('specialMeeting.dutiesNone')}</Text> : null}
          {mine.map((d) => (
            <View key={d.id} style={styles.dutyRow}>
              <Text style={styles.dutyPlace}>{dutyLabel(d, t)}</Text>
              <Text style={d.publisherId ? styles.dutyWho : styles.dutyNobody}>
                {personOf(d.publisherId) ?? t('duties.unassigned')}
              </Text>
            </View>
          ))}
          {mayFillDuties ? (
            <Pressable
              onPress={() =>
                router.push({
                  pathname: '/publishers/duties-meeting',
                  params: {
                    week: formatDateISO(startOfWeekMonday(new Date(`${event.date}T00:00:00`))),
                    meeting: 'special',
                  },
                })
              }
              hitSlop={6}
              accessibilityRole="link"
              style={styles.dutiesLink}
            >
              <Text style={styles.link}>{t('specialMeeting.dutiesOpen')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <View style={styles.factRow}>
        <Ionicons name="sparkles-outline" size={14} color="#0369a1" />
        <Text style={styles.factText}>
          {(data?.event.cleaningAfter ?? event.cleaningAfter ?? true)
            ? t('specialMeeting.cleaningOn')
            : t('specialMeeting.cleaningOff')}
        </Text>
      </View>
      <View style={styles.factRow}>
        <Ionicons name="people-outline" size={14} color="#475569" />
        <Text style={styles.factText}>
          {(data?.event.replacesKind ?? event.replacesKind)
            ? t('specialMeeting.attendanceAs', {
                kind: t(`specialMeeting.kindWord.${data?.event.replacesKind ?? event.replacesKind}`),
              })
            : t('specialMeeting.attendanceApart')}
        </Text>
      </View>

      {hiddenCount > 0 ? (
        <Text style={styles.hidden}>{t('specialEvents.replaced.hidden', { count: hiddenCount })}</Text>
      ) : null}
      {failed ? <Text style={styles.error}>{extractErrorMessage(failed)}</Text> : null}

      <AddLineSheet
        visible={adding}
        onClose={() => setAdding(false)}
        onAdd={async (label, minutes) => {
          await memorialApi.addLine(event.id, { section: 'programme', label, durationMinutes: minutes });
          invalidate();
          setAdding(false);
        }}
      />
    </View>
  );

  if (bare) {
    return (
      <View>
        {programme.length > 0 && !preparing ? (
          <Pressable
            onPress={() => void print()}
            style={({ pressed }) => [styles.bareprint, pressed && { opacity: 0.6 }]}
            accessibilityRole="button"
          >
            <Ionicons name="print-outline" size={16} color={SPECIAL_ACCENT} />
            <Text style={styles.bareprintText}>{t('common.print')}</Text>
          </Pressable>
        ) : null}
        {body}
      </View>
    );
  }

  return (
    <CollapsibleMeetingBlock
      accent={SPECIAL_ACCENT}
      icon="mic-outline"
      title={t('specialMeeting.title')}
      meta={metaOf(event, start, end, i18n.language, t('home.timeLater'))}
      metaAddress={event.address?.trim() || (event.elsewhere ? t('home.placeLater') : undefined)}
      assigned={filled}
      total={programme.length}
      showBadge={programme.length > 0}
      onPrint={programme.length > 0 ? print : undefined}
      actionLabel={canWrite && !published && programme.length > 0 ? t('specialMeeting.publish') : undefined}
      actionBusy={publishM.isPending}
      onAction={() => publishM.mutate()}
    >
      {body}
    </CollapsibleMeetingBlock>
  );
}

function metaOf(event: SpecialEvent, start: string | null, end: string | null, lang: string, later: string): string {
  const day = new Date(`${event.date}T00:00:00`).toLocaleDateString(lang, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  return `${day} · ${start ? (end ? `${start}–${end}` : start) : later}`;
}

function Line({
  line,
  at,
  canWrite,
  name,
  date,
  lang,
  onChange,
  onRemove,
}: {
  line: MemorialItem;
  at: { start: string; end: string; minutes: number | null } | null;
  canWrite: boolean;
  name: string | null;
  date: string;
  lang: string | null;
  onChange: (input: Parameters<typeof memorialApi.updateLine>[1]) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState(false);
  const isSong = SPECIAL_SONG_PARTS.has(line.partKey ?? '');
  const isChair = line.partKey === SPECIAL_PART.CHAIRMAN;
  const isInterpreter = line.partKey === SPECIAL_PART.INTERPRETER;
  const label = isInterpreter && lang ? `${line.label} · ${t('specialMeeting.into', { lang })}` : line.label;
  const minutesText =
    isChair || isInterpreter
      ? null
      : t('specialMeeting.minutes', { n: line.durationMinutes ?? 0 });

  return (
    <View style={styles.line} testID={`special-line-${line.partKey ?? line.id}`}>
      <View style={styles.lineHead}>
        <Text style={styles.time}>{at ? at.start : '—'}</Text>
        {minutesText ? <Text style={styles.minutes}>{minutesText}</Text> : null}
        {isChair ? <Text style={styles.minutes}>{t('specialMeeting.wholeMeeting')}</Text> : null}
        <View style={{ flex: 1 }} />
        {canWrite ? (
          <Pressable
            onPress={() => setEditing(true)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t('specialMeeting.editLine')}
          >
            <Ionicons name="ellipsis-horizontal" size={18} color="#94a3b8" />
          </Pressable>
        ) : null}
      </View>
      {isSong ? (
        <SongRow label={label} number={line.songNumber} canWrite={canWrite} onPick={(n) => onChange({ songNumber: n })} />
      ) : canWrite && !(typed || line.personText) ? (
        <>
          <PublisherSelector
            boxed
            label={label}
            value={line.publisherId}
            onChange={(pid) => onChange({ publisherId: pid, personText: null })}
            genderFilter={MEMORIAL_GENDER}
            excludeAppointments={MEMORIAL_NOT_BAPTIZED}
            absenceDate={date}
          />
          <Pressable
            onPress={() => setTyped(true)}
            hitSlop={6}
            accessibilityRole="button"
            style={styles.switchRow}
          >
            <Ionicons name="create-outline" size={13} color={SPECIAL_ACCENT} />
            <Text style={styles.link}>{t('specialMeeting.typeName')}</Text>
          </Pressable>
        </>
      ) : canWrite ? (
        <>
          <GuestBox
            label={label}
            value={line.personText}
            startOpen={typed && !line.personText}
            onSave={(text) => {
              onChange({ personText: text, publisherId: null });
              if (!text) setTyped(false);
            }}
            onCancel={() => {
              if (!line.personText) setTyped(false);
            }}
          />
          <Pressable
            onPress={() => {
              setTyped(false);
              if (line.personText) onChange({ personText: null });
            }}
            hitSlop={6}
            accessibilityRole="button"
            style={styles.switchRow}
          >
            <Ionicons name="people-outline" size={13} color={SPECIAL_ACCENT} />
            <Text style={styles.link}>{t('specialMeeting.pickBrother')}</Text>
          </Pressable>
        </>
      ) : (
        <>
          <Text style={styles.lineLabel}>{label}</Text>
          <View style={styles.readRow}>
            <Text style={styles.readValue}>{name || '—'}</Text>
            {line.personText ? <Text style={styles.guestTag}>{t('specialMeeting.guestTag')}</Text> : null}
          </View>
        </>
      )}
      {line.note ? <Text style={styles.noteText}>{line.note}</Text> : null}

      <LineSheet
        visible={editing}
        line={line}
        timed={!isChair && !isInterpreter}
        onClose={() => setEditing(false)}
        onSave={(input) => {
          onChange(input);
          setEditing(false);
        }}
        onRemove={() => {
          onRemove();
          setEditing(false);
        }}
      />
    </View>
  );
}

/**
 * A brother from another congregation on a line (review of R-12, Lionel
 * 10 December 2026: an invited congregation takes part too) — written by
 * hand, in a box that reads like the picker beside it, marked «гость».
 */
function GuestBox({
  label,
  value,
  startOpen,
  onSave,
  onCancel,
}: {
  label: string;
  value: string | null;
  startOpen: boolean;
  onSave: (text: string | null) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(startOpen);
  const [draft, setDraft] = useState(value ?? '');
  return (
    <>
      <Pressable
        onPress={() => {
          setDraft(value ?? '');
          setOpen(true);
        }}
        style={({ pressed }) => [styles.guestBox, pressed && { opacity: 0.7 }]}
        accessibilityRole="button"
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.boxLabel}>{label}</Text>
          <View style={styles.readRow}>
            <Text style={value ? styles.readValue : styles.emptyValue}>
              {value || t('specialMeeting.guestEmpty')}
            </Text>
            {value ? <Text style={styles.guestTag}>{t('specialMeeting.guestTag')}</Text> : null}
          </View>
        </View>
        <Ionicons name="chevron-forward" size={18} color="#cbd5e1" />
      </Pressable>
      <Sheet
        visible={open}
        variant="bottom"
        title={label}
        onClose={() => {
          setOpen(false);
          onCancel();
        }}
        closeLabel={t('common.cancel')}
        footer={
          <Pressable
            onPress={() => {
              onSave(draft.trim() || null);
              setOpen(false);
            }}
            style={styles.saveBtn}
            accessibilityRole="button"
          >
            <Text style={styles.saveBtnText}>{t('common.save')}</Text>
          </Pressable>
        }
      >
        <View style={{ padding: 16, gap: 8 }}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={t('specialMeeting.guestPlaceholder')}
            placeholderTextColor="#94a3b8"
            style={styles.input}
            autoFocus
            maxLength={120}
          />
          <Text style={styles.hint}>{t('specialMeeting.guestHint')}</Text>
        </View>
      </Sheet>
    </>
  );
}

/**
 * A short text the sheet keeps — the talk's theme, a guest speaker's name —
 * read in place and typed in a sheet of its own, where the keyboard cannot
 * cover it.
 */
function TextRow({
  label,
  value,
  canWrite,
  placeholder,
  startOpen = false,
  emptyText,
  onSave,
  onCancel,
}: {
  label: string;
  value: string | null;
  canWrite: boolean;
  placeholder: string;
  startOpen?: boolean;
  /** Said in place of «—» to whoever may fill it: «Вписать тему». */
  emptyText?: string;
  onSave: (text: string | null) => void;
  onCancel?: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(startOpen);
  const [draft, setDraft] = useState(value ?? '');
  return (
    <>
      <Pressable
        disabled={!canWrite}
        onPress={() => {
          setDraft(value ?? '');
          setOpen(true);
        }}
        style={styles.textRow}
        accessibilityRole={canWrite ? 'button' : undefined}
      >
        <Text style={styles.lineLabel}>{label}</Text>
        <View style={styles.readRow}>
          <Text style={value ? styles.readValue : emptyText ? styles.addValue : styles.emptyValue}>
            {value || emptyText || '—'}
          </Text>
          {canWrite && value ? <Ionicons name="create-outline" size={14} color="#94a3b8" /> : null}
        </View>
      </Pressable>
      <Sheet
        visible={open}
        variant="bottom"
        title={label}
        onClose={() => {
          setOpen(false);
          onCancel?.();
        }}
        closeLabel={t('common.cancel')}
        footer={
          <Pressable
            onPress={() => {
              onSave(draft.trim() || null);
              setOpen(false);
            }}
            style={styles.saveBtn}
            accessibilityRole="button"
          >
            <Text style={styles.saveBtnText}>{t('common.save')}</Text>
          </Pressable>
        }
      >
        <View style={{ padding: 16 }}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={placeholder}
            placeholderTextColor="#94a3b8"
            style={styles.input}
            autoFocus
            multiline
            maxLength={500}
          />
        </View>
      </Sheet>
    </>
  );
}

/** One line's own settings: its name, its minutes, its note — or taking it away. */
function LineSheet({
  visible,
  line,
  timed,
  onClose,
  onSave,
  onRemove,
}: {
  visible: boolean;
  line: MemorialItem;
  timed: boolean;
  onClose: () => void;
  onSave: (input: Parameters<typeof memorialApi.updateLine>[1]) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const [label, setLabel] = useState(line.label);
  const [minutes, setMinutes] = useState(String(line.durationMinutes ?? ''));
  const [note, setNote] = useState(line.note ?? '');
  const n = Number(minutes);
  const valid = label.trim().length > 0 && (!timed || (Number.isInteger(n) && n >= 0 && n <= 240));
  return (
    <Sheet
      visible={visible}
      variant="bottom"
      title={line.label}
      onClose={onClose}
      closeLabel={t('common.cancel')}
      footer={
        <Pressable
          disabled={!valid}
          onPress={() =>
            onSave({
              label: label.trim(),
              note: note.trim() || null,
              ...(timed ? { durationMinutes: n } : {}),
            })
          }
          style={[styles.saveBtn, !valid && { opacity: 0.5 }]}
          accessibilityRole="button"
        >
          <Text style={styles.saveBtnText}>{t('common.save')}</Text>
        </Pressable>
      }
    >
      <View style={{ gap: 12, padding: 16 }}>
        <Text style={styles.fieldLabel}>{t('specialMeeting.lineName')}</Text>
        <TextInput value={label} onChangeText={setLabel} style={styles.input} maxLength={200} />
        {timed ? (
          <>
            <Text style={styles.fieldLabel}>{t('specialMeeting.lineMinutes')}</Text>
            <View style={styles.stepper}>
              {[-5, -1].map((d) => (
                <Pressable
                  key={d}
                  onPress={() => setMinutes(String(Math.max(0, (Number(minutes) || 0) + d)))}
                  style={styles.stepBtn}
                  accessibilityRole="button"
                >
                  <Text style={styles.stepText}>{d}</Text>
                </Pressable>
              ))}
              <TextInput
                value={minutes}
                onChangeText={(v) => setMinutes(v.replace(/[^0-9]/g, ''))}
                keyboardType="number-pad"
                style={[styles.input, styles.stepInput]}
                maxLength={3}
              />
              {[1, 5].map((d) => (
                <Pressable
                  key={d}
                  onPress={() => setMinutes(String(Math.min(240, (Number(minutes) || 0) + d)))}
                  style={styles.stepBtn}
                  accessibilityRole="button"
                >
                  <Text style={styles.stepText}>+{d}</Text>
                </Pressable>
              ))}
            </View>
          </>
        ) : null}
        <Text style={styles.fieldLabel}>{t('specialMeeting.lineNote')}</Text>
        <TextInput value={note} onChangeText={setNote} style={styles.input} multiline maxLength={500} />
        <Pressable onPress={onRemove} style={styles.removeRow} accessibilityRole="button">
          <Ionicons name="trash-outline" size={16} color="#dc2626" />
          <Text style={styles.removeText}>{t('specialMeeting.removeLine')}</Text>
        </Pressable>
      </View>
    </Sheet>
  );
}

function AddLineSheet({
  visible,
  onClose,
  onAdd,
}: {
  visible: boolean;
  onClose: () => void;
  onAdd: (label: string, minutes: number) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [label, setLabel] = useState('');
  const [minutes, setMinutes] = useState('5');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = Number(minutes);
  const valid = label.trim().length > 0 && Number.isInteger(n) && n >= 0 && n <= 240;
  return (
    <Sheet
      visible={visible}
      variant="bottom"
      title={t('specialMeeting.addLine')}
      onClose={onClose}
      closeLabel={t('common.cancel')}
      footer={
        <Pressable
          disabled={!valid || busy}
          onPress={async () => {
            setBusy(true);
            setError(null);
            try {
              await onAdd(label.trim(), n);
              setLabel('');
              setMinutes('5');
            } catch (e) {
              setError(extractErrorMessage(e));
            } finally {
              setBusy(false);
            }
          }}
          style={[styles.saveBtn, (!valid || busy) && { opacity: 0.5 }]}
          accessibilityRole="button"
        >
          <Text style={styles.saveBtnText}>{t('specialMeeting.addLine')}</Text>
        </Pressable>
      }
    >
      <View style={{ gap: 12, padding: 16 }}>
        <Text style={styles.fieldLabel}>{t('specialMeeting.lineName')}</Text>
        <TextInput
          value={label}
          onChangeText={setLabel}
          style={styles.input}
          placeholder={t('specialMeeting.lineNamePlaceholder')}
          placeholderTextColor="#94a3b8"
          maxLength={200}
        />
        <Text style={styles.fieldLabel}>{t('specialMeeting.lineMinutes')}</Text>
        <TextInput
          value={minutes}
          onChangeText={(v) => setMinutes(v.replace(/[^0-9]/g, ''))}
          keyboardType="number-pad"
          style={[styles.input, styles.stepInput]}
          maxLength={3}
        />
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  preparing: { fontFamily: 'Manrope_400Regular', fontSize: 14, color: SPECIAL_ACCENT, paddingVertical: 10 },
  bareprint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-end',
    paddingVertical: 4,
    paddingHorizontal: 2,
    marginBottom: 4,
  },
  bareprintText: { fontSize: 13, color: SPECIAL_ACCENT, fontFamily: 'Manrope_600SemiBold' },
  body: { gap: 10, paddingHorizontal: 16, paddingBottom: 16 },
  stateDraft: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#fef3c7',
    borderRadius: 8,
    padding: 10,
  },
  stateDraftText: { flex: 1, minWidth: 180, fontSize: 12, fontFamily: 'Manrope_600SemiBold', color: '#b45309' },
  statePub: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#dcfce7',
    borderRadius: 8,
    padding: 10,
  },
  statePubText: { flex: 1, fontSize: 12, fontFamily: 'Manrope_600SemiBold', color: '#15803d' },
  publishBtn: {
    backgroundColor: SPECIAL_ACCENT,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    minWidth: 96,
    alignItems: 'center',
  },
  publishText: { color: '#fff', fontSize: 13, fontFamily: 'Manrope_700Bold' },
  line: { gap: 6, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  lineHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  time: {
    fontFamily: 'Manrope_700Bold',
    fontSize: 13,
    color: SPECIAL_ACCENT,
    fontVariant: ['tabular-nums'],
    minWidth: 42,
  },
  minutes: {
    fontFamily: 'Manrope_600SemiBold',
    fontSize: 11,
    color: '#64748b',
    backgroundColor: '#f1f5f9',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
    overflow: 'hidden',
  },
  lineLabel: { fontSize: 13, fontFamily: 'Manrope_600SemiBold', color: '#334155' },
  readValue: { fontFamily: 'Manrope_400Regular', fontSize: 15, color: '#0f172a' },
  emptyValue: { fontFamily: 'Manrope_400Regular', fontSize: 15, color: '#94a3b8' },
  addValue: { fontFamily: 'Manrope_600SemiBold', fontSize: 14, color: SPECIAL_ACCENT },
  textRow: { gap: 2, paddingVertical: 4 },
  readRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  guestTag: {
    fontFamily: 'Manrope_600SemiBold',
    fontSize: 11,
    color: '#4f46e5',
    backgroundColor: '#eef2ff',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 1,
    overflow: 'hidden',
  },
  guestBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    backgroundColor: '#fff',
  },
  boxLabel: { fontFamily: 'Manrope_600SemiBold', fontSize: 12, color: '#64748b' },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', paddingVertical: 2 },
  noteText: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#64748b', lineHeight: 17 },
  link: { fontFamily: 'Manrope_600SemiBold', fontSize: 12, color: SPECIAL_ACCENT },
  dutiesLink: { paddingTop: 6 },
  addLine: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 10 },
  addLineText: { fontFamily: 'Manrope_600SemiBold', fontSize: 14, color: SPECIAL_ACCENT },
  hint: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#94a3b8', lineHeight: 17 },
  sectionLabel: {
    fontSize: 11,
    fontFamily: 'Manrope_700Bold',
    color: '#64748b',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 4,
  },
  duties: { paddingTop: 10, borderTopWidth: 1, borderTopColor: '#f1f5f9', gap: 4 },
  dutyRow: { flexDirection: 'row', gap: 10, alignItems: 'baseline' },
  dutyPlace: { flex: 1, fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#475569' },
  dutyWho: { flexShrink: 1, fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#0f172a', textAlign: 'right' },
  dutyNobody: { flexShrink: 1, fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#94a3b8', textAlign: 'right' },
  factRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  factText: { flex: 1, fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#475569', lineHeight: 17 },
  emptyBox: { alignItems: 'center', gap: 10, paddingVertical: 14 },
  emptyText: { fontFamily: 'Manrope_400Regular', fontSize: 14, color: '#64748b', textAlign: 'center' },
  prepareBtn: { backgroundColor: SPECIAL_ACCENT, borderRadius: 10, paddingVertical: 11, paddingHorizontal: 20 },
  prepareBtnText: { color: '#fff', fontSize: 15, fontFamily: 'Manrope_700Bold' },
  hidden: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#b45309', marginTop: 6 },
  error: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#dc2626' },
  fieldLabel: { fontFamily: 'Manrope_700Bold', fontSize: 12, color: '#475569' },
  input: {
    fontFamily: 'Manrope_400Regular',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: '#0f172a',
  },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepBtn: {
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    minWidth: 40,
    alignItems: 'center',
  },
  stepText: { fontFamily: 'Manrope_700Bold', fontSize: 13, color: '#334155' },
  stepInput: { width: 64, textAlign: 'center' },
  saveBtn: { backgroundColor: SPECIAL_ACCENT, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  saveBtnText: { color: '#fff', fontSize: 15, fontFamily: 'Manrope_700Bold' },
  removeRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8 },
  removeText: { fontFamily: 'Manrope_600SemiBold', fontSize: 14, color: '#dc2626' },
});
