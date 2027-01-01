import { getCurrentAccount } from '@/lib/auth/account'
import { loadDocument } from '@/lib/billing/documents'
import { BillingError, billingErrorResponse } from '@/lib/billing/error'
import { pdfName, renderPdf } from '@/lib/billing/pdf'

/** GET /api/billing/documents/[id]/pdf — any member. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const doc = await loadDocument(supabase, accountId, (await params).id)
    if (!doc) throw new BillingError('notFound', 404)
    return new Response(Buffer.from(await renderPdf(doc)), {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `inline; filename="${pdfName(doc.number)}"`,
        'cache-control': 'private, no-store',
      },
    })
  } catch (err) {
    return billingErrorResponse(err)
  }
}
