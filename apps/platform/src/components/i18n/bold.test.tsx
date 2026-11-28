import { render } from '@testing-library/react'

import { Bold } from './bold'

test('only the <b> parts of a sentence are bold', () => {
  const { container } = render(
    <p>
      <Bold text="Calendar sync comes with the <b>Basic</b> plan. <i>x</i>" />
    </p>,
  )
  expect(container.querySelector('strong')?.textContent).toBe('Basic')
  expect(container.textContent).toBe('Calendar sync comes with the Basic plan. <i>x</i>')
})

test('a sentence that starts or ends with a bold part', () => {
  const { container } = render(
    <p>
      <Bold text="<b>Pro</b> and <b>Business</b>" />
    </p>,
  )
  expect([...container.querySelectorAll('strong')].map((node) => node.textContent)).toEqual([
    'Pro',
    'Business',
  ])
})
