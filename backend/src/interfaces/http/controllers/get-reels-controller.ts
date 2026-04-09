import type { FastifyReply, FastifyRequest } from 'fastify'

import { isAppError, UpstreamScraperError } from '../../../domain/errors.js'
import type { GetRecentReelsOverviewUseCase } from '../../../application/use-cases/get-recent-reels-overview.js'
import { presentError, presentRecentReels } from '../presenters/reels-response-presenter.js'

type RequestParams = {
  username: string
}

export class GetReelsController {
  constructor(private readonly getRecentReelsUseCase: GetRecentReelsOverviewUseCase) {}

  async handle(request: FastifyRequest<{ Params: RequestParams }>, reply: FastifyReply) {
    try {
      const result = await this.getRecentReelsUseCase.execute({
        username: request.params.username,
      })

      return reply.code(200).send(presentRecentReels(result))
    } catch (error) {
      request.log.error(error)

      if (isAppError(error)) {
        return reply.code(error.statusCode).send(presentError(error))
      }

      const fallbackError = new UpstreamScraperError()
      return reply.code(fallbackError.statusCode).send(presentError(fallbackError))
    }
  }
}
