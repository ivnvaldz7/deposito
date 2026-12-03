# Stock: PDF y compartir

## Documento elegido

Una tabla A4 vertical con Producto / Presentación, Lote, Vencimiento, Depósito y Acondicionado. Conserva los ceros. Fuente de cuerpo de 9,3 puntos; filas adaptadas al texto y continuación con encabezados repetidos si crece el listado. Sin columna total, totales por sector, subtítulo, marca, fecha visible ni pie de página. El título `STOCK DE PRODUCTO TERMINADO` tiene 8 puntos, un punto más que los encabezados de columna (7 puntos). Se conserva el tamaño del cuerpo (9,3 puntos) y se aprovecha el espacio liberado para más filas.

La consulta y los permisos del endpoint existente `GET /api/ale-bet/stock/export.pdf` se conservan. No se modifica inventario. Tanto exportar como compartir generan el mismo documento con los saldos al momento de la solicitud.

## Compartir

`Compartir por WhatsApp` prepara un archivo PDF y abre un diálogo. Cuando el navegador admite compartir archivos, `Compartir archivo` abre el menú del dispositivo con una acción directa del usuario; este elige WhatsApp. La preparación se separa de esa acción para conservar la activación requerida por el navegador. Cancelar no descarga ni envía otro archivo.

En equipos o conexiones que no admiten compartir archivos (por ejemplo, determinados accesos LAN por HTTP), el diálogo permite descargar el PDF y abrir WhatsApp para adjuntarlo manualmente. No se publica el PDF ni se crea un enlace público a los datos. No se informa que un mensaje haya sido enviado por el mero cierre del menú del dispositivo.
