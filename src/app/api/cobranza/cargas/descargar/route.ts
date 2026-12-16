import { NextResponse, type NextRequest } from 'next/server';
import { handleApiError } from '@/lib/api/error-handler';
import { generarCarteraCargaXlsx } from '@/lib/cobranza/export-cartera-carga-xlsx';
import { requirePermission } from '@/lib/middleware/auth';
import { PERMISO } from '@/lib/permissions/permiso-codes';

export const maxDuration = 300;

export async function GET(req: NextRequest) {
  try {
    const usuario = await requirePermission(req, PERMISO.CARTERA_READ);
    const idcarga = Number(req.nextUrl.searchParams.get('idcarga'));
    if (!Number.isInteger(idcarga) || idcarga <= 0) {
      return NextResponse.json(
        { success: false, error: 'Carga inválida.' },
        { status: 400 },
      );
    }

    const archivo = await generarCarteraCargaXlsx(idcarga, usuario.idusuario);
    if (!archivo) {
      return NextResponse.json(
        { success: false, error: 'Esta carga no tiene una cartera histórica disponible.' },
        { status: 404 },
      );
    }

    return new NextResponse(new Uint8Array(archivo.contenido), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${archivo.nombreArchivo}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
