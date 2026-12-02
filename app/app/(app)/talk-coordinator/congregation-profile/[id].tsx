import { useLocalSearchParams } from "expo-router";
import { CongregationProfile } from "../../../../components/talk-coordinator/CongregationProfile";

/** The card alone; the body lives in components/talk-coordinator. */
export default function CongregationProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <CongregationProfile id={id} />;
}
