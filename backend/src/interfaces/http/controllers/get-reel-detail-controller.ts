import type { FastifyReply, FastifyRequest } from 'fastify'

import { isAppError, UpstreamScraperError } from '../../../domain/errors.js'
import type { GetReelDetailUseCase } from '../../../application/use-cases/get-reel-detail.js'
import { presentError, presentReelDetail } from '../presenters/reels-response-presenter.js'

type RequestParams = {
  shortcode: string
}

export class GetReelDetailController {
  constructor(private readonly getReelDetailUseCase: GetReelDetailUseCase) {}

  async handle(request: FastifyRequest<{ Params: RequestParams }>, reply: FastifyReply) {
    try {
      const result = await this.getReelDetailUseCase.execute({
        shortcode: request.params.shortcode,
      })

      return reply.code(200).send(presentReelDetail(result))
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
