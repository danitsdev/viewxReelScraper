export class AppError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly code: string,
  ) {
    super(message)
    this.name = new.target.name
  }
}

export class InvalidUsernameError extends AppError {
  constructor() {
    super('Provide a valid public Instagram username.', 400, 'INVALID_USERNAME')
  }
}

export class InvalidShortcodeError extends AppError {
  constructor() {
    super('Provide a valid Instagram reel shortcode.', 400, 'INVALID_SHORTCODE')
  }
}

export class PrivateProfileError extends AppError {
  constructor(username: string) {
    super(`The profile @${username} is private or unavailable for anonymous access.`, 403, 'PRIVATE_PROFILE')
  }
}

export class ProfileNotFoundError extends AppError {
  constructor(username: string) {
    super(`The profile @${username} was not found.`, 404, 'PROFILE_NOT_FOUND')
  }
}

export class RateLimitError extends AppError {
  constructor() {
    super('Instagram temporarily blocked the request. Try again in a few minutes.', 429, 'RATE_LIMITED')
  }
}

export class UpstreamScraperError extends AppError {
  constructor(message = 'Instagram returned an unexpected response.') {
    super(message, 502, 'UPSTREAM_SCRAPER_ERROR')
  }
}

export class ReelNotFoundError extends AppError {
  constructor(shortcode: string) {
    super(`The reel ${shortcode} was not found.`, 404, 'REEL_NOT_FOUND')
  }
}

export class NotImplementedError extends AppError {
  constructor(message: string) {
    super(message, 501, 'NOT_IMPLEMENTED')
  }
}

export const isAppError = (error: unknown): error is AppError => error instanceof AppError
