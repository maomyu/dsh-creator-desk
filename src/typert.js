import { descriptors as imageRequests } from './studios/image/src/typert.js'
import { descriptors as videoRequests } from './studios/video/src/typert.js'

export const PACKAGE = 'dsh-creator-desk'
export const SERVICE = 'creatorDesk'

const codec = {
  mode: 'strict',
  typeSymbol: 'CreatorDeskJson',
  create: () => ({
    parse(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new TypeError('Expected an object')
      return value
    },
  }),
}

export const descriptors = [
  {
    id: SERVICE + '/request',
    service: SERVICE,
    namespace: SERVICE,
    method: 'request',
    invocation: { kind: 'direct' },
    parameters: [{ name: 'input', wire: 'input', source: 'json', codec }],
    cancellation: { parameter: 'signal' },
    result: codec,
  },
  ...imageRequests,
  ...videoRequests,
]

export const TYPERT = {
  package: PACKAGE,
  face: 'host',
  schemas: [],
  model: { services: [], events: [], objects: [] },
  invocations: descriptors,
}
