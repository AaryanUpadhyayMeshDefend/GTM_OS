"""Allowlisted adapter to the unmodified upstream library; no shell/code execution."""
import contextlib
import importlib.util
import inspect
import io
import json
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2] / 'vendor' / 'linkedin-skills'
sys.path.insert(0, str(ROOT))
os.environ.pop('LINKEDIN_SKILLS_CUSTOM_POSTER', None)
os.environ.setdefault('APIFY_TOKEN', os.environ.get('APIFY_API_TOKEN', os.environ.get('APIFY_API_KEY', '')))

def functions():
    import lib
    from lib.apify_client import ApifyClient
    from lib.publora_client import PubloraClient
    result = {name: getattr(lib, name) for name in (
        'parse_linkedin_url', 'render_approval_card', 'publish', 'unpublish', 'repost',
        'illustrate', 'illustrate_set', 'refine', 'available_models', 'card', 'quote_card', 'available_templates')}
    for name in ('fetch_post', 'fetch_post_comments', 'fetch_user_recent_comments', 'fetch_post_engagers'):
        method = getattr(ApifyClient, name)
        def call(_method=method, **kwargs):
            return _method(ApifyClient(), **kwargs)
        call.__signature__ = inspect.signature(method).replace(parameters=[p for n,p in inspect.signature(method).parameters.items() if n != 'self'])
        call.__doc__ = method.__doc__
        result[name] = call
    for name in ('list_platform_connections', 'get_post', 'delete_post', 'delete_comment', 'create_reaction'):
        method = getattr(PubloraClient, name)
        def call(_method=method, **kwargs):
            return _method(PubloraClient(), **kwargs)
        call.__signature__ = inspect.signature(method).replace(parameters=[p for n,p in inspect.signature(method).parameters.items() if n != 'self'])
        call.__doc__ = method.__doc__
        result[name] = call
    return result

def detectors(text):
    spec = importlib.util.spec_from_file_location('skill_detectors', ROOT/'skills/linkedin-humanizer/scripts/test_detectors.py')
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    results = module.run_parallel(text)
    return {'results':[vars(item) for item in results], 'report':module.render_report(text, results)}

def main():
    payload = json.load(sys.stdin)
    funcs = functions()
    if payload['tool'] == 'catalog':
        return {name:{'signature':str(inspect.signature(fn)), 'description':inspect.getdoc(fn) or ''} for name,fn in funcs.items()}
    if payload['tool'] == 'detector_spread':
        return detectors(**payload.get('args', {}))
    if payload['tool'] not in funcs:
        raise ValueError('Unknown integration action')
    return funcs[payload['tool']](**payload.get('args', {}))

if __name__ == '__main__':
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            result = main()
        print(json.dumps({'result':result}, ensure_ascii=False, default=str))
    except Exception as exc:
        print(json.dumps({'error':str(exc)}, ensure_ascii=False))
        sys.exit(1)
