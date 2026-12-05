import { useQuery } from '@tanstack/react-query';
import { guideImagesApi } from './api';

/**
 * The cleaning instruction pictures by name (cleaning R-10). The list comes
 * once a day; each address names its version and is cached by the image
 * loader like any picture, so after the first look it shows without asking.
 */
export function useGuideImages(): {
  uri: (name: string) => string | null;
  loading: boolean;
  failed: boolean;
} {
  const q = useQuery({
    queryKey: ['guide-images'],
    queryFn: () => guideImagesApi.list(),
    staleTime: 12 * 60 * 60 * 1000,
    gcTime: 24 * 60 * 60 * 1000,
  });
  const byName = new Map((q.data ?? []).map((x) => [x.name, guideImagesApi.absolute(x.url)]));
  return {
    uri: (name) => byName.get(name) ?? null,
    loading: q.isLoading,
    failed: q.isError,
  };
}
