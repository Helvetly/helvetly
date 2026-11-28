import { TooltipProvider } from '@helvetly/ui/components/tooltip'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'

import { api } from '@/lib/api'

import { BankFields, type BankValues } from './bank-fields'

const postFinance = { bank_name: 'PostFinance AG', bic: 'POFICHBEXXX' }
const zkb = { bank_name: 'Zürcher Kantonalbank', bic: 'ZKBKCHZZ80A' }
const postFinanceIban = 'CH58 0900 0000 0001 2345 6'
const zkbIban = 'CH06 0070 0000 0001 2345 6'

function form(initial: Partial<BankValues> = {}) {
  function Form() {
    const [values, setValues] = useState({ iban: '', bank_name: '', bic: '', ...initial })
    return (
      <TooltipProvider>
        <BankFields
          idPrefix="test"
          values={values}
          errors={{}}
          inputClassName=""
          onChange={(patch) => setValues((current) => ({ ...current, ...patch }))}
        />
      </TooltipProvider>
    )
  }
  render(<Form />)
  return {
    iban: screen.getByLabelText('IBAN'),
    name: screen.getByLabelText('Bank name'),
    bic: screen.getByLabelText('BIC / SWIFT'),
  }
}

afterEach(() => vi.restoreAllMocks())

test('fills empty fields and refreshes earlier detections while preserving manual edits', async () => {
  const lookup = vi
    .spyOn(api, 'lookupBank')
    .mockResolvedValueOnce({ data: postFinance })
    .mockResolvedValueOnce({ data: zkb })
  const { iban, name, bic } = form()

  fireEvent.change(iban, { target: { value: postFinanceIban } })
  await waitFor(() => expect(name).toHaveValue(postFinance.bank_name))
  expect(bic).toHaveValue(postFinance.bic)
  expect(screen.getByRole('status')).toHaveTextContent('Detected from IBAN')
  expect(lookup).toHaveBeenCalledWith('CH', '09000', expect.any(AbortSignal))

  fireEvent.change(name, { target: { value: 'My bank' } })
  fireEvent.change(iban, { target: { value: zkbIban } })
  await waitFor(() => expect(bic).toHaveValue(zkb.bic))
  expect(name).toHaveValue('My bank')
})

test('ignores stale responses and preserves text typed while the latest lookup is pending', async () => {
  const older = Promise.withResolvers<{ data: typeof postFinance }>()
  const newer = Promise.withResolvers<{ data: typeof zkb }>()
  vi.spyOn(api, 'lookupBank').mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)
  const { iban, name, bic } = form()

  fireEvent.change(iban, { target: { value: postFinanceIban } })
  fireEvent.change(iban, { target: { value: zkbIban } })
  fireEvent.change(bic, { target: { value: 'MYBKCHZZ' } })
  await act(async () => newer.resolve({ data: zkb }))
  await act(async () => older.resolve({ data: postFinance }))
  expect(name).toHaveValue(zkb.bank_name)
  expect(bic).toHaveValue('MYBKCHZZ')
})

test.each([
  ['BE71 0961 2345 6769', 'BE', '096'],
  ['CZ65 0800 0000 1920 0014 5399', 'CZ', '0800'],
  ['DE89 3704 0044 0532 0130 00', 'DE', '37040044'],
  ['ES91 2100 0418 4502 0005 1332', 'ES', '2100'],
  ['FR14 2004 1010 0505 0001 3M02 606', 'FR', '20041'],
  ['MT84 MALT 0110 0001 2345 MTLC AST0 01S', 'MT', 'MALT'],
  ['SI56 1910 0001 2345 438', 'SI', '19100'],
  ['SK68 0720 0002 8919 8742 6353', 'SK', '0720'],
])('autofills for %s using only its country and bank code', async (example, country, bankCode) => {
  const result = { bank_name: 'Bank from directory', bic: 'BANKDEFFXXX' }
  const lookup = vi.spyOn(api, 'lookupBank').mockResolvedValue({ data: result })
  const { iban, name, bic } = form()

  fireEvent.change(iban, { target: { value: example.toLowerCase() } })

  await waitFor(() => expect(name).toHaveValue(result.bank_name))
  expect(bic).toHaveValue(result.bic)
  expect(lookup).toHaveBeenCalledExactlyOnceWith(country, bankCode, expect.any(AbortSignal))
})

test('leaves saved details alone for invalid, unsupported and unknown IBANs', async () => {
  const lookup = vi.spyOn(api, 'lookupBank').mockResolvedValue({ data: null })
  const { iban, name, bic } = form({ ...postFinance, iban: postFinanceIban })

  fireEvent.change(iban, { target: { value: 'CH00 0900 0000 0001 2345 6' } })
  fireEvent.change(iban, { target: { value: 'DE00 3704 0044 0532 0130 00' } })
  fireEvent.change(iban, { target: { value: 'GB29 NWBK 6016 1331 9268 19' } })
  expect(lookup).not.toHaveBeenCalled()

  await act(async () => fireEvent.change(iban, { target: { value: 'CH93 0076 2011 6238 5295 7' } }))
  expect(lookup).toHaveBeenCalledWith('CH', '00762', expect.any(AbortSignal))
  expect(name).toHaveValue(postFinance.bank_name)
  expect(bic).toHaveValue(postFinance.bic)
  expect(screen.getByRole('status')).toBeEmptyDOMElement()
})
