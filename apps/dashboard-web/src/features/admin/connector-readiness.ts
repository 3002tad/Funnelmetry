import { useQuery } from '@tanstack/react-query'
import { apiRequest } from '../../lib/api'

type ConnectorReadiness = {
  status: 'STARTING' | 'CONNECTING' | 'READY' | 'DEGRADED' | 'BLOCKED' | 'STOPPED' | 'UNVERIFIED'
  last_success_at: string | null
  checked_at: string
  reachable: boolean
  error_present: boolean | null
}

export function useConnectorReadiness(userId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ['connector-readiness', userId],
    queryFn: ({ signal }) => apiRequest<ConnectorReadiness>('/api/v2/admin/connector-readiness', { signal }),
    enabled,
    retry: false,
    gcTime: 0,
  })
}
