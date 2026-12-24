import { extractMeshyMetadata } from '../lib/extractor.mjs';

export async function POST(request) {
    try {
        let body;
        try {
            body = await request.json();
        } catch {
            return Response.json(
                { error: 'Invalid JSON request body.' },
                { status: 400 }
            );
        }

        const { url } = body || {};
        if (!url || typeof url !== 'string') {
            return Response.json(
                { error: 'Please provide a valid Meshy shareable link or code.' },
                { status: 400 }
            );
        }

        const metadata = await extractMeshyMetadata(url);
        return Response.json({
            success: true,
            data: metadata
        });
    } catch (err) {
        console.error('Error in /api/extract:', err.message);
        return Response.json(
            { error: err.message || 'Failed to extract model details from the provided link.' },
            { status: 500 }
        );
    }
}
