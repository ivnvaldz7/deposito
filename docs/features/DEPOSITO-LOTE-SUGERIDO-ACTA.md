# Depósito — consecutivo sugerido en Actas

## Problema y corrección

Al seleccionar un producto, el formulario limpiaba el lote en todas las categorías. Para etiquetas y demás materiales esa limpieza borraba el consecutivo ya consultado; el efecto que trae la sugerencia no volvía a ejecutarse. La limpieza del lote y vencimiento al cambiar de producto queda limitada a drogas, donde evita heredar datos de otra partida. Para materiales se conserva tanto la sugerencia automática como una edición manual.

## Verificación — 11/11/2026

- La nueva prueba reprodujo el problema y luego pasó para etiqueta, mercado Argentina y selección del producto; también comprobó la conservación de un valor editado.
- Suite de ActaNuevaPage: 28 pruebas aprobadas. Typecheck del cliente: aprobado.
- Lectura del generador en producción: siguiente lote calculado `3551` al momento de la verificación; no reserva ese número.
- Compilación publicada: solo cambió el código normalizado de ActaNuevaPage; los demás módulos, recursos compartidos, HTML, estilos y archivos públicos coincidieron. El servidor sirve el archivo publicado con HTTP 200 y hash coincidente, y health indica base conectada.
