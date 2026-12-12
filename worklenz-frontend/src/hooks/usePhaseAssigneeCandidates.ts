import { useCallback, useEffect, useRef, useState } from 'react';
import { phasesApiService } from '@/api/taskAttributes/phases/phases.api.service';
import { IPhaseAssigneeCandidate } from '@/types/tasks/taskPhase.types';

interface UsePhaseAssigneeCandidatesResult {
  candidates: IPhaseAssigneeCandidate[];
  isLoading: boolean;
  hasError: boolean;
  reload: () => void;
}

/**
 * Loads the people who can be assigned to the project's phases: every active, non-guest member of
 * the project's team, not only project members. Someone who is not a project member gets
 * phase-only access (they see only the phases they are assigned to).
 * Loads when `isEnabled` turns on (e.g. when a picker opens) and ignores out-of-date responses.
 */
export const usePhaseAssigneeCandidates = (
  projectId: string | null | undefined,
  isEnabled: boolean
): UsePhaseAssigneeCandidatesResult => {
  const [candidates, setCandidates] = useState<IPhaseAssigneeCandidate[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [hasError, setHasError] = useState(false);
  const requestIdRef = useRef(0);

  const load = useCallback(async () => {
    if (!projectId) return;
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    setHasError(false);
    try {
      const response = await phasesApiService.getAssigneeCandidates(projectId);
      if (requestId !== requestIdRef.current) return;
      if (response.done && Array.isArray(response.body)) {
        setCandidates(response.body);
      } else {
        setHasError(true);
      }
    } catch {
      if (requestId === requestIdRef.current) setHasError(true);
    } finally {
      if (requestId === requestIdRef.current) setIsLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (isEnabled && projectId) {
      void load();
    }
  }, [isEnabled, projectId, load]);

  const reload = useCallback(() => {
    void load();
  }, [load]);

  return { candidates, isLoading, hasError, reload };
};
