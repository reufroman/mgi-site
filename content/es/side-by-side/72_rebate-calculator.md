# Side-by-side: Rebate Calculator / Calculadora de reembolsos

Status: Full translation of the live English page (Dec 8, 2026). Needs a Spanish-speaker read (Cinthia) before release.
Page ID: `ST-009` | Group: Core
EN route: `/rebates/calculator/`
ES route: `/es/reembolsos/calculadora/`
Schema type: WebPage
Meta title ES: Lista de reembolsos para su proyecto de calefacción
Meta description ES: Reembolsos: organice los datos que pide un programa antes de contar con un beneficio. MGI Heating and Air, (970) 287-1673.

| Field | English | Spanish | Notes |
|---|---|---|---|
| Eyebrow | Rebate planning | Planear sus reembolsos | |
| H1 / title | Organize the rebate questions. | Organice sus preguntas sobre reembolsos. | |
| Summary | Use this planning tool to collect the facts a program check needs. It cannot determine eligibility or promise an incentive amount. | Use esta herramienta para juntar los datos que se necesitan para consultar un programa. No puede decidir si usted califica ni prometer el monto de un incentivo. | |
| CTA | Request service | Solicite servicio | |
| Section 1 heading | Build your rebate checklist. | Arme su lista para el reembolso. | Form heading; form strings below. |
| Section 1 body | Choose your project stage to see what to gather. This tool does not calculate a rebate or confirm eligibility. Gather your utility bill, equipment proposal, and project dates. Check requirements and application timing with the program administrator before counting a rebate. | Elija en qué etapa está su proyecto para ver qué debe juntar. Esta herramienta no calcula un reembolso ni confirma si usted califica. Junte su recibo de luz o gas, la propuesta del equipo y las fechas del proyecto. Revise los requisitos y las fechas para solicitar con el administrador del programa antes de contar con un reembolso. | Second part is the no-JavaScript fallback text. |
| Section 2 heading | Account details first | Primero, los datos de su cuenta | |
| Section 2 body | Gather the service address and the actual electric and gas providers. Do not select a program from the mailing city alone. | Junte la dirección del servicio y los nombres reales de sus compañías de luz y gas. No elija un programa solo por la ciudad de su dirección postal. | |
| Section 3 heading | Equipment and timing | Equipo y fechas | |
| Section 3 body | Gather the proposed model, installation scope and timing. Ask whether approval is needed before work starts. | Junte el modelo propuesto, el alcance de la instalación y las fechas. Pregunte si se necesita aprobación antes de empezar el trabajo. | |
| Section 4 heading | A useful next check | Un siguiente paso útil | |
| Section 4 body | Take the collected details to the current official program or a qualified advisor. Keep possible amounts outside a final budget until verified. | Lleve los datos que juntó al programa oficial vigente o a un asesor calificado. No incluya montos posibles en su presupuesto final hasta que estén confirmados. | |
| Section 5 heading | Keep your options together. | Tenga sus opciones juntas. | |
| Section 5 body | Your answers stay on this page. Nothing is sent to MGI. | Sus respuestas se quedan en esta página. No se envía nada a MGI. | |
| Section 5 link 1 | `/rebates/` | Reembolsos | |
| Section 5 link 2 | `/financing/` | Financiamiento | |
| Section 5 link 3 | `/contact/` | Contacto | |

## Form strings
Source: /home/user/mgi-site/src/components/Eligibility.astro. `${provider}` is what the visitor types; `${project}` is the Spanish option text in lower case.
- Build your rebate checklist. => Arme su lista para el reembolso.
- Choose your project stage to see what to gather. This tool does not calculate a rebate or confirm eligibility. => Elija en qué etapa está su proyecto para ver qué debe juntar. Esta herramienta no calcula un reembolso ni confirma si usted califica.
- Electric or gas provider (optional) => Compañía de luz o gas (opcional)
- Check the name on your bill => Revise el nombre en su recibo
- Planned equipment => Equipo que planea instalar
- Heat pump => Bomba de calor
- Heat-pump water heater => Calentador de agua con bomba de calor
- Other equipment => Otro equipo
- Not sure yet => Todavía no sé
- Has the work started? => ¿Ya empezó el trabajo?
- Still planning => Todavía lo estoy planeando
- Already started or finished => Ya empezó o ya terminó
- Not sure => No estoy seguro
- Show my checklist => Ver mi lista
- Gather your utility bill, equipment proposal, and project dates. Check requirements and application timing with the program administrator before counting a rebate. => Junte su recibo de luz o gas, la propuesta del equipo y las fechas del proyecto. Revise los requisitos y las fechas para solicitar con el administrador del programa antes de contar con un reembolso.
- Your next checks => Lo que debe revisar ahora
- Check the current program for your ${provider} account. => Revise el programa vigente para su cuenta de ${provider}.
- Find your electric and gas provider names on your current bills. => Busque los nombres de sus compañías de luz y gas en sus recibos actuales.
- Get a project recommendation before checking equipment requirements. => Pida una recomendación para su proyecto antes de revisar los requisitos del equipo.
- Gather the exact model and installation proposal for ${project}. => Junte el modelo exacto y la propuesta de instalación para su ${project}.
- Check application deadlines and whether approval was required before the work. => Revise las fechas límite para solicitar y si se necesitaba aprobación antes del trabajo.
- Ask whether approval is needed before you purchase equipment or start work. => Pregunte si se necesita aprobación antes de comprar el equipo o empezar el trabajo.
- Confirm the project dates and application timing. => Confirme las fechas del proyecto y cuándo debe presentar la solicitud.
- Confirm installer requirements, current funding, and any home or income requirements with the program administrator. => Confirme con el administrador del programa los requisitos para el instalador, los fondos disponibles y cualquier requisito de vivienda o de ingresos.
- Eligibility is not confirmed. Do not subtract a benefit from the project total until it is verified. => No está confirmado que usted califique. No reste un beneficio del total del proyecto hasta que esté verificado.
- Your answers stay on this page. Nothing is sent to MGI. => Sus respuestas se quedan en esta página. No se envía nada a MGI.

## Notes
- The code compares option values in English ('Not sure yet', 'Already started or finished', 'Still planning'). If the Spanish form shows Spanish options, keep the English values in `value=` or update the comparisons.
- "${project}" is lower-cased in code and is never "Not sure yet" in this message, so it reads "para su bomba de calor", "para su calentador de agua con bomba de calor" or "para su otro equipo".

## Exact keep-in-English items
- Brand: MGI Heating and Air
