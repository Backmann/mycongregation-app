import { useLocalSearchParams } from "expo-router";
import { SpeakerProfile } from "../../../../components/talk-coordinator/SpeakerProfile";

/** The card alone; the body lives in components/talk-coordinator. */
export default function SpeakerProfileScreen() {
  const { id, mergeWith } = useLocalSearchParams<{ id: string; mergeWith?: string }>();
  return <SpeakerProfile id={id} mergeWith={mergeWith} />;
}
