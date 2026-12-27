import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { Request, Response } from 'express';

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const request = host.switchToHttp().getRequest<Request>();
    const status = error instanceof HttpException ? error.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const body = error instanceof HttpException ? error.getResponse() : undefined;
    response.status(status).type('application/problem+json').json({
      type: 'about:blank', title: status >= 500 ? 'Internal Server Error' : 'Request Error', status,
      detail: status<500&&typeof body === 'string' ? body : undefined, instance: request.path,
      code: status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_INVALID'
    });
  }
}
