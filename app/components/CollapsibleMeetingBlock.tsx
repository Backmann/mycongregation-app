import { ReactNode, useEffect, useRef, useState } from 'react';
import {
  LayoutAnimation,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  UIManager,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import i18n from '../lib/i18n';

// Enable LayoutAnimation on Android (no-op on iOS/web where it's on by default).
if (
  Platform.OS === 'android' &&
  UIManager.setLayoutAnimationEnabledExperimental
) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const DEFAULT_ACCENT = '#1e6b8c';

/**
 * Top-level collapsible section for the week view (meetings, duties, cleaning,
 * field-service). The header shows an accent stripe + tinted icon, the title,
 * an optional meta line and an optional assigned/total progress badge. Opening
 * and closing is animated and screen-local (not persisted).
 */
export function CollapsibleMeetingBlock({
  title,
  meta,
  metaAddress,
  assigned,
  total,
  actionLabel,
  onAction,
  actionBusy,
  onPrint,
  printBusy,
  initiallyOpen = false,
  openSignal,
  showBadge = true,
  accent = DEFAULT_ACCENT,
  icon = 'calendar-outline',
  banner,
  children,
}: {
  title: string;
  meta?: string | null;
  /** Optional second meta line (e.g. the meeting address) with a pin icon. */
  metaAddress?: string | null;
  assigned: number;
  total: number;
  /** Header action (e.g. Publish); rendered only when both are set. */
  actionLabel?: string;
  onAction?: () => void;
  actionBusy?: boolean;
  /** Optional print action — shows a print icon in the header. */
  onPrint?: () => void;
  printBusy?: boolean;
  initiallyOpen?: boolean;
  /**
   * Changing this value forces the section open — used when the week drawer
   * jumps straight to a specific meeting.
   */
  openSignal?: number;
  /** Show the assigned/total progress badge (meetings only). */
  showBadge?: boolean;
  /** Section accent colour (stripe + icon tint). */
  accent?: string;
  /** Section icon shown in the tinted circle. */
  icon?: keyof typeof Ionicons.glyphMap;
  /**
   * Shown under the header whether the section is open or not — what must
   * not be missed with the meeting folded (when its edits go out).
   */
  banner?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  // Open on demand (drawer jump), without touching the user's manual toggling.
  const lastSignal = useRef(openSignal);
  useEffect(() => {
    if (openSignal === undefined || openSignal === lastSignal.current) return;
    lastSignal.current = openSignal;
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setOpen(true);
  }, [openSignal]);
  const complete = total > 0 && assigned === total;

  const toggle = () => {
    LayoutAnimation.configureNext(
      LayoutAnimation.create(
        220,
        LayoutAnimation.Types.easeInEaseOut,
        LayoutAnimation.Properties.opacity,
      ),
    );
    setOpen((v) => !v);
  };

  return (
    <View style={styles.wrap}>
      <Pressable
        style={({ pressed }) => [styles.header, pressed && styles.headerPressed]}
        onPress={toggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
      >
        <View style={[styles.stripe, { backgroundColor: accent }]} />
        <View style={[styles.iconWrap, { backgroundColor: tint(accent) }]}>
          <Ionicons name={icon} size={20} color={accent} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>{title}</Text>
          {meta ? (
            <View style={styles.metaLine}>
              <Ionicons name="calendar-outline" size={12} color="#64748b" />
              <Text style={styles.meta}>{meta}</Text>
            </View>
          ) : null}
          {metaAddress ? (
            <View style={styles.metaLine}>
              <Ionicons name="location-outline" size={12} color="#94a3b8" />
              <Text style={styles.metaAddr} numberOfLines={2}>
                {metaAddress}
              </Text>
            </View>
          ) : null}
        </View>
        {/* Progress badge and the print button share one narrow column, so the
            title keeps the width it needs on phone screens. */}
        {showBadge || onPrint ? (
          <View style={styles.rightCol}>
            {showBadge ? (
              <View
                style={[
                  styles.badge,
                  complete ? styles.badgeDone : styles.badgeOpen,
                ]}
              >
                <Text
                  style={[
                    styles.badgeText,
                    complete ? styles.badgeTextDone : styles.badgeTextOpen,
                  ]}
                >
                  {assigned}/{total}
                </Text>
              </View>
            ) : null}
            {onPrint ? (
              <Pressable
                style={({ pressed }) => [
                  styles.printBtn,
                  pressed && styles.actionBtnPressed,
                  printBusy && styles.actionBtnDisabled,
                ]}
                onPress={onPrint}
                disabled={!!printBusy}
                hitSlop={8}
                // An icon alone said nothing to a screen reader, nor to the
                // walk that pressed every labelled button (23 October 2026).
                accessibilityRole="button"
                accessibilityLabel={i18n.t('common.print')}
              >
                <Ionicons
                  name={printBusy ? 'hourglass-outline' : 'print-outline'}
                  size={18}
                  color={accent}
                />
              </Pressable>
            ) : null}
          </View>
        ) : null}
        <Ionicons
          name={open ? 'chevron-up' : 'chevron-down'}
          size={18}
          color="#94a3b8"
        />
      </Pressable>
      {/* Its own line under the title (programme audit, 20 November 2026):
          beside it, on a phone, the title broke into three lines and the
          address was cut. */}
      {actionLabel && onAction ? (
        <View style={styles.actionRow}>
          <Pressable
            style={({ pressed }) => [
              styles.actionBtn,
              { backgroundColor: accent },
              pressed && styles.actionBtnPressed,
              actionBusy && styles.actionBtnDisabled,
            ]}
            onPress={onAction}
            disabled={!!actionBusy}
            accessibilityRole="button"
          >
            <Text style={styles.actionBtnText}>
              {actionBusy ? '…' : actionLabel}
            </Text>
          </Pressable>
        </View>
      ) : null}
      {banner}
      {open ? children : null}
    </View>
  );
}

/** Light tint of an accent colour for icon backgrounds (accent + alpha). */
function tint(hex: string): string {
  // Render the accent at ~14% opacity over white by appending an alpha byte.
  return `${hex}22`;
}

const styles = StyleSheet.create({
  actionRow: { paddingHorizontal: 16, paddingBottom: 12, alignItems: 'flex-end' },
  wrap: {
    marginTop: 12,
    backgroundColor: '#ffffff',
    borderRadius: 16,
    overflow: 'hidden',
    // Soft elevation (web + native).
    shadowColor: '#0f172a',
    shadowOpacity: 0.06,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#ffffff',
    paddingHorizontal: 16,
    paddingVertical: 14,
    paddingLeft: 18,
  },
  headerPressed: { backgroundColor: '#f8fafc' },
  stripe: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 4,
  },
  iconWrap: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBtn: {
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  actionBtnPressed: { opacity: 0.8 },
  rightCol: { alignItems: 'center', gap: 6, marginRight: 8 },
  printBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f1f5f9',
  },
  actionBtnDisabled: { opacity: 0.5 },
  actionBtnText: { color: '#fff', fontSize: 12, fontFamily: 'Manrope_700Bold',},
  title: {
    fontSize: 14,
    fontFamily: 'Manrope_700Bold',
    color: '#0f172a',
    letterSpacing: 0.2,
  },
  metaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 2,
  },
  metaAddr: { fontFamily: 'Manrope_400Regular', flex: 1, fontSize: 12, color: '#64748b' },
  meta: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#64748b' },
  badge: {
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 4,
  },
  badgeOpen: { backgroundColor: '#fef3c7' },
  badgeDone: { backgroundColor: '#dcfce7' },
  badgeText: { fontSize: 12, fontFamily: 'Manrope_800ExtraBold',},
  badgeTextOpen: { color: '#b45309' },
  badgeTextDone: { color: '#15803d' },
});
