export function GET() {
    return Response.json({
        status: 'ok',
        service: 'meshy-extractor-vercel',
        timestamp: new Date().toISOString()
    });
}
