import { fetchMeshyCdnResponse } from '../lib/meshy-proxy.mjs';

export async function GET(request) {
    try {
        const { searchParams } = new URL(request.url);
        const modelUrl = searchParams.get('modelUrl');
        const token = searchParams.get('token');
        const { upstream, contentLength } = await fetchMeshyCdnResponse(modelUrl, {
            token,
            headers: request.headers,
            host: request.headers.get('host')
        });

        const headers = new Headers({
            'Content-Type': 'application/octet-stream',
            'Cache-Control': 'private, no-store'
        });
        if (contentLength) {
            headers.set('Content-Length', contentLength);
        }

        return new Response(upstream.body, {
            status: 200,
            headers
        });
    } catch (err) {
        const status = err.statusCode || 500;
        return Response.json(
            { error: err.message || 'Failed to proxy encrypted model payload.' },
            { status }
        );
    }
}
