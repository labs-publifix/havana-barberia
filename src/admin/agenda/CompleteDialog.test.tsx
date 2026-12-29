import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Appointment, Product, Service } from '@/domain/types'
import { CompleteDialog } from './CompleteDialog'

const a = { id: 'a1', customer: { name: 'Ana Ríos' }, totalPrice: 280 } as Appointment
const cera = { id: 'cera', name: 'Cera mate', price: 150, active: true } as Product

describe('CompleteDialog', () => {
  it('charges products, a discount and a mixed payment in one ticket', async () => {
    const onConfirm = vi.fn()
    const user = userEvent.setup()
    render(
      <CompleteDialog
        appointment={a}
        open
        busy={false}
        error={null}
        onCancel={() => {}}
        onConfirm={onConfirm}
        products={[cera]}
        canAuthorize={false}
      />,
    )
    await user.click(screen.getByRole('switch', { name: 'Agregar productos' }))
    await user.click(screen.getByRole('button', { name: 'Agregar uno de Cera mate' }))
    await user.click(screen.getByRole('switch', { name: 'Aplicar descuento' }))
    await user.type(screen.getByLabelText('Descuento'), '30')
    await user.type(screen.getByLabelText('Motivo'), 'Cliente frecuente')
    await user.click(screen.getByRole('button', { name: /Completar/ }))
    expect(screen.getByText(/correo y la contraseña del dueño o gerente/)).toBeInTheDocument()
    await user.type(screen.getByLabelText('Correo de quien autoriza'), 'gerencia@havana.test')
    await user.type(screen.getByLabelText('Contraseña'), 'demo1234')
    await user.click(screen.getByRole('switch', { name: 'Pago mixto' }))
    await user.type(screen.getByLabelText('Efectivo'), '200')
    expect(screen.getByText('Faltan $200 de $400.')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Tarjeta'), '200')
    await user.click(screen.getByRole('button', { name: 'Completar · $400' }))
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'cash',
        splits: [
          { method: 'cash', amount: 200 },
          { method: 'card', amount: 200 },
        ],
        products: [{ productId: 'cera', qty: 1 }],
        discount: {
          amount: 30,
          reason: 'Cliente frecuente',
          authorizer: { email: 'gerencia@havana.test', password: 'demo1234' },
        },
      }),
      expect.any(Boolean),
      undefined, // no correction reason when charging
    )
  })

  it('ties the discount to one product: the services are charged in full', async () => {
    const onConfirm = vi.fn()
    const user = userEvent.setup()
    render(
      <CompleteDialog
        appointment={{ ...a, serviceIds: ['corte'] }}
        open
        busy={false}
        error={null}
        onCancel={() => {}}
        onConfirm={onConfirm}
        products={[cera]}
        services={[{ id: 'corte', name: 'Corte', price: 280, active: true } as Service]}
        canAuthorize
      />,
    )
    await user.click(screen.getByRole('switch', { name: 'Agregar productos' }))
    await user.click(screen.getByRole('button', { name: 'Agregar uno de Cera mate' }))
    await user.click(screen.getByRole('switch', { name: 'Aplicar descuento' }))
    await user.click(screen.getByRole('combobox', { name: 'Aplicar a' }))
    await user.click(await screen.findByRole('option', { name: 'Producto · Cera mate' }))
    await user.type(screen.getByLabelText('Descuento'), '200')
    await user.type(screen.getByLabelText('Motivo'), 'Promoción')
    await user.click(screen.getByRole('radio', { name: /Efectivo/ }))
    await user.click(screen.getByRole('button', { name: /Completar/ }))
    expect(screen.getByText(/no puede ser mayor a \$150/)).toBeInTheDocument()
    await user.clear(screen.getByLabelText('Descuento'))
    await user.type(screen.getByLabelText('Descuento'), '50')
    // $280 corte + $150 cera − $50 on the wax.
    await user.click(screen.getByRole('button', { name: 'Completar · $380' }))
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        discount: { amount: 50, reason: 'Promoción', target: { kind: 'product', id: 'cera' } },
      }),
      expect.any(Boolean),
      undefined,
    )
  })

  it('correcting cash to card moves the tip too (paid the same way)', async () => {
    const onConfirm = vi.fn()
    const user = userEvent.setup()
    const charged = { ...a, serviceIds: ['corte'] } as Appointment
    render(
      <CompleteDialog
        appointment={charged}
        open
        busy={false}
        error={null}
        onCancel={() => {}}
        onConfirm={onConfirm}
        correcting={{ method: 'cash', amount: 280, tip: 50, tipMethod: 'cash' } as Appointment['payment'] & object}
        services={[{ id: 'corte', name: 'Corte', price: 280, durationMin: 45, active: true } as never]}
        canAuthorize
      />,
    )
    await user.click(screen.getAllByRole('radio', { name: 'Tarjeta' })[0]!)
    await user.type(screen.getByLabelText('Motivo de la corrección'), 'Fue con tarjeta')
    await user.click(screen.getByRole('button', { name: /Guardar corrección/ }))
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'card', tip: 50, tipMethod: 'card' }),
      expect.any(Boolean),
      'Fue con tarjeta',
    )
  })
})
