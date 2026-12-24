import { fetchMeshyCdnResponse } from '../lib/meshy-proxy.mjs';

export async function GET(request) {
    try {
        const { searchParams } = new URL(request.url);
        const modelUrl = searchParams.get('modelUrl');
        const { upstream, contentLength } = await fetchMeshyCdnResponse(modelUrl);

        const headers = new Headers({
            'Content-Type': 'application/octet-stream',
            'Cache-Control': 'public, max-age=3600'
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
