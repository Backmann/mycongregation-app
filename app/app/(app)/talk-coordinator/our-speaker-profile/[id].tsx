import { useLocalSearchParams } from "expo-router";
import { OurSpeakerProfile } from "../../../../components/talk-coordinator/OurSpeakerProfile";

/** The card alone; the body lives in components/talk-coordinator. */
export default function OurSpeakerProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <OurSpeakerProfile id={id} />;
}
