import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { renderWithQueryClient as render } from '@/test-utils'
import ProveedoresPage from '../ProveedoresPage'

vi.mock('../ZeroxPage', () => ({ default: () => <p>Existencias ZEROX</p> }))
vi.mock('../EstebanPage', () => ({ default: () => <p>Pedidos Esteban</p> }))

describe('Proveedores', () => {
  it('conserva ZEROX y ofrece una vista separada para Esteban', async () => {
    render(<ProveedoresPage />)
    expect(await screen.findByText('Existencias ZEROX')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Esteban · Estuches' }))
    expect(await screen.findByText('Pedidos Esteban')).toBeVisible()
    expect(screen.getByText('Existencias ZEROX')).not.toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'ZEROX · Frascos y tapas' }))
    expect(screen.getByText('Existencias ZEROX')).toBeVisible()
    expect(screen.getByText('Pedidos Esteban')).not.toBeVisible()
  })
})
