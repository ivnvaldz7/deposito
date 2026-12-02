# Selector de producto — foco con teclado

## Alcance

- Hacer más visible la opción activa del selector de producto al navegar con flechas.
- Conservar la familia de color actual y el comportamiento del teclado.

## No objetivos

- Cambiar la paleta global, la búsqueda, el orden o la selección de productos.

## Restricciones

- El selector y el árbol de trabajo tienen cambios previos que deben preservarse.
- La publicación del cliente debe respetar el control de alcance por sección.

## Nivel de riesgo

`estándar`: ajuste visual acotado al componente de cliente.

## Criterios de aceptación

- La opción marcada con flechas presenta mayor contraste respecto del resto de la lista.
- La selección por Enter y el atributo `aria-activedescendant` siguen funcionando.
- La paleta global no cambia.

## Implementación y verificación

- El fondo de la opción activa mezcla 88 % de `surface-bright` con 12 % de `on-surface`, lo que aclara el tono oscuro y oscurece el claro sin introducir un color nuevo.
- Verificar con la prueba focalizada del selector, typecheck y compilación candidata; comparar el alcance antes de publicar.
