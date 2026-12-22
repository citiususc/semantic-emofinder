"""English API errors with stable codes for client-side localization."""
import json
from pathlib import Path
from fastapi import Request
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse

ERROR_CODES = json.loads(Path(__file__).with_name('error_messages.json').read_text())


def error_code(message):
    return ERROR_CODES.get(str(message).removeprefix('Value error, '))


async def http_error(request: Request, exc: HTTPException):
    return JSONResponse({'detail': exc.detail, 'code': error_code(exc.detail) or 'errors.request'},
                        status_code=exc.status_code, headers=exc.headers)


async def validation_error(request: Request, exc: RequestValidationError):
    errors = []
    for issue in exc.errors():
        message = issue['msg'].removeprefix('Value error, ')
        code = error_code(message) or ('errors.required' if issue['type'] == 'missing' else 'errors.invalidFields')
        errors.append({'loc': issue['loc'], 'type': issue['type'], 'msg': message, 'code': code})
    return JSONResponse({'detail': errors}, status_code=422)
