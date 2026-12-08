import type { Route, RouteMapBinding } from './types'

export function routesForMap(routes: Route[] | null, bindings: RouteMapBinding[] | null, mapKey?: string) {
  if (!mapKey || !routes || !bindings) return []
  const bound = new Set(bindings.filter(item => item.mapKey === mapKey).map(item => item.routeId))
  return routes.filter(route => bound.has(route.id))
}
