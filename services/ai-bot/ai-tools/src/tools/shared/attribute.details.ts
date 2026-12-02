//
// Copyright © 2026 TraceX.
// Copyright © 2026 TraceX SAS.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//

import { type PlatformContext } from '@hcengineering/ai-core'
import { type AnyAttribute } from '@hcengineering/core'
import { translate } from '@hcengineering/platform'
import { Type, type Static } from 'typebox'
import { AttributeTypeSchema, buildAttributeType } from './attribute.type'
import { isNullableCardAttribute } from '../card/attribute-values'
import { isReadonlyAttribute, isSystemAttribute } from '../card/utils'

export const AttributeDetailsSchema = Type.Object(
  {
    key: Type.String({
      description: 'Stable attribute key.'
    }),
    ownerId: Type.String({
      description: 'ID of the class or tag that declares the field. For inherited fields this is the parent class ID.'
    }),
    label: Type.String({
      description: 'Human-readable attribute label.'
    }),
    description: Type.String({
      description: 'Human-readable attribute description.'
    }),
    type: Type.With(AttributeTypeSchema, {
      description: 'Attribute type summary.'
    }),
    system: Type.Boolean({
      description: 'Whether this is a system attribute that should normally not be set by agents.'
    }),
    readonly: Type.Boolean({
      description: 'Whether this attribute is readonly.'
    }),
    required: Type.Boolean({
      description:
        'Whether card creation requires a filled value for this field. A nonempty card default can satisfy it.'
    }),
    nullable: Type.Boolean({
      description: 'Whether card_update accepts null as the attribute value.'
    }),
    defaultValue: Type.Optional(
      Type.Unknown({
        description: 'Non-null default configured in the model. Omitted when there is no default.'
      })
    ),
    hidden: Type.Boolean({
      description: 'Whether this attribute is hidden from regular card UI.'
    })
  },
  {
    description: 'Attribute details.'
  }
)

export type AttributeDetails = Static<typeof AttributeDetailsSchema>

export async function buildAttributeDetails (
  toolCtx: PlatformContext,
  attr: AnyAttribute,
  required = false
): Promise<AttributeDetails> {
  const { hierarchy, model } = toolCtx
  return {
    key: attr.name,
    ownerId: attr.attributeOf,
    type: await buildAttributeType(hierarchy, model, attr.type),
    label: await translate(attr.label, {}),
    description: await translate(attr.description ?? attr.label, {}),
    system: isSystemAttribute(attr),
    readonly: isReadonlyAttribute(attr),
    required,
    nullable: isNullableCardAttribute(attr),
    ...(attr.defaultValue != null ? { defaultValue: attr.defaultValue } : {}),
    hidden: attr.hidden ?? false
  }
}
