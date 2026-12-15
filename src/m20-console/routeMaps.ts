import type { Route, RouteMapBinding } from './types'

type VersionedRoute = Pick<Route, 'id' | 'version'>

/** The service can return the previous binding when the latest PUT failed. */
export function routeBindingIndex(bindings: RouteMapBinding[] | null | undefined) {
  const index = new Map<string, RouteMapBinding | null>()
  if (Array.isArray(bindings)) {
    for (const binding of bindings) {
      if (binding?.routeId) index.set(binding.routeId, index.has(binding.routeId) ? null : binding)
    }
  }
  return index
}

export function matchesRouteBinding(
  route: VersionedRoute | null | undefined,
  bindings: RouteMapBinding[] | Map<string, RouteMapBinding | null> | null | undefined,
  mapKey: string | null | undefined,
  mapRevision: string | null | undefined,
): boolean {
  if (typeof mapRevision !== 'string' || !mapRevision.trim() || !mapKey || !route?.id || !Number.isSafeInteger(route.version) || route.version < 1) return false
  const index = bindings instanceof Map ? bindings : routeBindingIndex(bindings)
  const record = index.get(route.id)
  return record?.routeId === route.id && record.routeVersion === route.version && record.mapKey === mapKey
    && record.mapRevision === mapRevision
}

export function routesForMap(routes: Route[] | null, bindings: RouteMapBinding[] | null, mapKey: string, mapRevision: string | null | undefined) {
  if (!mapKey || !Array.isArray(routes) || !Array.isArray(bindings)) return []
  const index = routeBindingIndex(bindings)
  return routes.filter(route => matchesRouteBinding(route, index, mapKey, mapRevision))
}
