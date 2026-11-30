import { useRef } from "react";
import { UndoProvider } from "../../lib/undo";
import { Redirect, Tabs, usePathname } from "expo-router";
import { returnPath } from "../../lib/return-path";
import {
  BottomTabBar,
  type BottomTabBarProps,
} from "@react-navigation/bottom-tabs";
import { CommonActions } from "@react-navigation/native";
import { NavHistoryTracker, sectionToRoot } from "../../components/NavHistory";
import { clearForeign, isForeign } from "../../lib/nav-history";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ActivityIndicator, View, useWindowDimensions } from "react-native";
import { SideNav } from "../../components/SideNav";
import { SIDE_NAV_FROM } from "../../lib/screen-width";
import { Ionicons } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../lib/auth";
import { usePushNotifications } from "../../lib/push-notifications";
import { useDeviceNotifySync } from "../../lib/notify-device";
import { ContactsCheckPrompt } from "../../components/ContactsCheckPrompt";
import { UpdateBanner } from '../../components/UpdateBanner';
import { AppLock } from '../../components/AppLock';
import { ConnectionPill, NoConnectionScreen } from '../../components/ConnectionState';
/**
 * Which visible tab a hidden section belongs to (28 September, Lionel
 * agreed: «экран всегда подсвечивает вкладку, из которой в него попадают»).
 *
 * Sections such as «Отсутствия» or «Задачи» live in folders of their own,
 * hidden from the bar, and while one was open NO tab was lit — the reader
 * could not tell where he was, and «назад» felt random. Each is opened from
 * one place; that place's tab stays lit.
 */
const PARENT_TAB: Record<string, string> = {
  "special-events": "schedule",
  "local-needs": "schedule",
  announcements: "publishers",
  absences: "publishers",
  tasks: "publishers",
  "pioneer-school": "publishers",
  "talk-coordinator": "publishers",
  cleaning: "publishers",
  "service-groups": "publishers",
  "service-reports": "cart",
};

function TabBar(props: BottomTabBarProps & { side?: boolean }) {
  const { state, navigation, side } = props;
  const current = state.routes[state.index]?.name;
  const parentName = current ? PARENT_TAB[current] : undefined;
  const parentIndex = parentName
    ? state.routes.findIndex((r) => r.name === parentName)
    : -1;
  // An iPad on its side and a computer: the same tabs down the left edge
  // (components/SideNav.tsx, 22 October 2026).
  if (side) return <SideNav {...props} litIndex={parentIndex < 0 ? state.index : parentIndex} />;
  if (parentIndex < 0) return <BottomTabBar {...props} />;
  const parent = state.routes[parentIndex];
  // The bar thinks the parent tab is the open one, so a press on it would
  // do nothing; here it goes to that tab, as a press on any other tab does.
  const nav = new Proxy(navigation, {
    get(target, key, receiver) {
      if (key !== "emit") return Reflect.get(target, key, receiver);
      return (event: Parameters<typeof navigation.emit>[0]) => {
        const result = target.emit(event);
        if (
          event.type === "tabPress" &&
          event.target === parent.key &&
          !(result as { defaultPrevented?: boolean }).defaultPrevented
        ) {
          target.dispatch({
            ...CommonActions.navigate(parent),
            target: state.key,
          });
        }
        return result;
      };
    },
  });
  return (
    <BottomTabBar
      {...props}
      navigation={nav}
      state={{ ...state, index: parentIndex }}
    />
  );
}

export default function AppLayout() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const side = width >= SIDE_NAV_FROM;
  const { user, isLoading, unreachable } = useAuth();
  const { t } = useTranslation();
  // A page opened by its address comes back after signing in (lib/return-path.ts).
  const pathname = usePathname();
  // Only a page opened while nobody was signed in comes back — never the page
  // of a person who has just signed out (lib/auth.tsx resetNav).
  const hadUser = useRef(false);
  if (user) hadUser.current = true;
  usePushNotifications();
  useDeviceNotifySync();
  if (isLoading) {
    return (
      <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
        <ActivityIndicator size="large" />
      </View>
    );
  }
  if (!user) {
    // Nobody could be asked who is signed in — which is not «signed out».
    if (unreachable) return <NoConnectionScreen />;
    const next = hadUser.current ? null : returnPath(pathname);
    return <Redirect href={(next ? { pathname: "/(auth)/login", params: { next } } : "/(auth)/login") as never} />;
  }
  // The screen on the stage never sees the app's sections — not by a menu,
  // not by an address typed in (app/stage.tsx; the server refuses it the
  // data as well, server common/stage.ts).
  if (user.role === "stage") return <Redirect href={"/stage" as never} />;
  return (
    <AppLock>
      {/* Above everything, because after the next native build every phone has
          to install a new APK — and an app that says so itself saves telling
          each brother by hand. */}
      <UpdateBanner />
      <ContactsCheckPrompt />
      <NavHistoryTracker parentTab={PARENT_TAB} />
      <UndoProvider>
      <Tabs
        tabBar={(props) => <TabBar {...props} side={side} />}
        // A section whose screen on top was opened from another section opens
        // at its first screen when its tab is pressed (lib/nav-history.ts,
        // 19 October 2026): before, the tab showed that foreign screen and the
        // person could not find the section's own start.
        screenListeners={({ navigation, route }) => ({
          tabPress: () => {
            // Pressed again, or its top screen came from another section:
            // the section opens at its first screen (components/NavHistory).
            if (!isForeign(route.name) && !navigation.isFocused()) return;
            clearForeign(route.name);
            sectionToRoot(route.name);
          },
        })}
        screenOptions={{
          headerShown: false,
          tabBarPosition: side ? "left" : "bottom",
          tabBarActiveTintColor: "#0ea5e9",
          tabBarInactiveTintColor: "#64748b",
          // Read out of the library's own source, not inferred from pictures:
          // the bar's height is the CONSTANT 49 plus the device inset, and each
          // tab adds 5 of padding top and bottom — so 39 is all the content
          // ever gets. An icon of 24 and a label line of about 14 make 38: it
          // fits by a hair, and the tails of «р» and «у» fall outside. That is
          // the fixed edge, and no line height can move it — which is exactly
          // what four rounds of measuring showed.
          //
          // The same function reads `height` from this style FIRST and returns
          // it instead of its 49. So asking for more room is the library's own
          // mechanism, not a fight with it. 56 gives the label the few pixels
          // it was short of.
          //
          // Asked for EVERYWHERE, not only where the device reports an inset.
          // Chrome on Android reports none, so the guard kept the fix away
          // from it and it went on clipping — the last place still cut after
          // the iPad came right.
          //
          // Widening this is safe in a way the earlier attempt was not: that
          // one set paddings alongside the height and so took room AWAY from
          // the desktop, which never had the problem. This sets height alone,
          // and 56 exceeds the library's 49 — every platform gets more room
          // than before, none gets less.
          tabBarStyle: { height: 56 + insets.bottom },
          // The labels in the app's own face (14 October 2026). The library
          // draws them in the system font at weight 500; on Android a weight
          // over a custom family is not found and Roboto is drawn, so the
          // weight is set back to normal and the face carries it.
          tabBarLabelStyle: { fontFamily: "Manrope_600SemiBold", fontWeight: "normal" },
          // No height, no padding, no line height set here — on purpose.
          //
          // The tab bar ALREADY adds the device's bottom inset itself; the
          // library does it inside BottomTabBar. The only reason iOS looked
          // wrong was that the inset read as ZERO until viewport-fit=cover was
          // added to the page. Once that landed, nothing else was needed.
          //
          // Every pixel measured here was therefore fighting the library's own
          // correct sizing, and it showed: a height that suited an iPhone
          // clipped the labels on an iPad, and one that suited both wasted half
          // a centimetre. Four rounds of tuning were undone by deleting the
          // tuning.
        }}
      >
        <Tabs.Screen
          name="home"
          options={{
            // A fixed handle for the phone checks, whatever the language.
            tabBarButtonTestID: "tab-home",
            title: t("tabs.home"),
            tabBarIcon: ({ color, size, focused }) => (
              <Ionicons
                name={focused ? "home" : "home-outline"}
                color={focused ? color : "#185FA5"}
                size={size}
              />
            ),
          }}
        />
        <Tabs.Screen
          name="schedule"
          options={{
            tabBarButtonTestID: "tab-schedule",
            title: t("tabs.schedule"),
            tabBarIcon: ({ color, size, focused }) => (
              <Ionicons
                name={focused ? "calendar" : "calendar-outline"}
                color={focused ? color : "#BA7517"}
                size={size}
              />
            ),
          }}
        />
        <Tabs.Screen
          name="publishers"
          options={{
            tabBarButtonTestID: "tab-publishers",
            title: t("tabs.publishers"),
            // Shown to everyone: behind it are the congregation's contents, each
            // door shown by its own right. The roster stays as closed as it was.
            tabBarIcon: ({ color, size, focused }) => (
              <Ionicons
                name={focused ? "people" : "people-outline"}
                color={focused ? color : "#7F77DD"}
                size={size}
              />
            ),
          }}
        />
        <Tabs.Screen
          name="service-groups"
          options={{
            tabBarButtonTestID: "tab-service-groups",
            title: t("tabs.groups"),
            href: null, // moved to the Publishers header
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="grid" color={color} size={size} />
            ),
          }}
        />
        <Tabs.Screen
          name="cart"
          options={{
            tabBarButtonTestID: "tab-cart",
            title: t("tabs.cart"),
            tabBarIcon: ({ color, size, focused }) => (
              <Ionicons
                name={focused ? "navigate" : "navigate-outline"}
                color={focused ? color : "#1D9E75"}
                size={size}
              />
            ),
          }}
        />
        <Tabs.Screen name="service-reports" options={{ href: null }} />
        <Tabs.Screen
          name="profile"
          options={{
            tabBarButtonTestID: "tab-profile",
            title: t("tabs.profile"),
            tabBarIcon: ({ color, size, focused }) => (
              <Ionicons
                name={focused ? "person-circle" : "person-circle-outline"}
                color={color}
                size={size}
              />
            ),
          }}
        />
        <Tabs.Screen name="special-events" options={{ href: null }} />
        <Tabs.Screen name="absences" options={{ href: null }} />
        <Tabs.Screen name="local-needs" options={{ href: null }} />
        <Tabs.Screen name="announcements" options={{ href: null }} />
        <Tabs.Screen name="tasks" options={{ href: null }} />
        <Tabs.Screen name="pioneer-school" options={{ href: null }} />
        <Tabs.Screen name="talk-coordinator" options={{ href: null }} />
        <Tabs.Screen name="cleaning" options={{ href: null }} />
      </Tabs>
      </UndoProvider>
      <ConnectionPill />
    </AppLock>
  );
}
